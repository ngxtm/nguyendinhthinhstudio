import { Client } from 'pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PricingService } from '../src/pricing/pricing.service';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  galleryBaseline,
  scanMigration,
  startAlbumPostgres,
} from './album-postgres';

describe('application table privileges on PostgreSQL 17', () => {
  jest.setTimeout(110_000);
  let database: Awaited<ReturnType<typeof startAlbumPostgres>>;
  let owner: Client;
  let admin: Client;

  // Discover the baseline independently of the migration's allowlist.
  async function tableAccess() {
    const result = await owner.query<{
      name: string;
      rls: boolean;
      exposed: boolean;
    }>(`
      SELECT c.relname AS name, c.relrowsecurity AS rls, EXISTS (
        SELECT FROM pg_roles r WHERE r.rolname IN ('anon', 'authenticated', 'service_role')
        AND (has_table_privilege(r.oid, c.oid,
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
          OR has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
      ) AS exposed
      FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
        AND c.relname NOT IN ('admin_audit_events', 'user_roles', 'unrelated_probe')
      ORDER BY c.relname
    `);
    return result.rows;
  }

  beforeAll(async () => {
    database = await startAlbumPostgres();
    database.deploy(galleryBaseline);
    owner = new Client({ connectionString: database.url });
    admin = new Client({
      connectionString: database.container.getConnectionUri(),
    });
    await owner.connect();
    await admin.connect();
    await admin.query('ALTER ROLE postgres NOCREATEROLE');
    await admin.query(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT INSERT ON TABLES TO anon',
    );
    await owner.query(`
      CREATE TABLE public."Staff" (id text PRIMARY KEY, "fullName" text NOT NULL);
      CREATE TABLE public."SiteSettings" (
        key text PRIMARY KEY, value text NOT NULL, "updatedAt" timestamp(3) NOT NULL
      );
      ALTER TABLE public."Staff" ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public."SiteSettings" ENABLE ROW LEVEL SECURITY;
      INSERT INTO public."Staff" VALUES ('legacy', 'Demo');
      INSERT INTO public."SiteSettings" VALUES ('legacy', '{"enabled":false}', '2026-01-01');
      INSERT INTO public."Tag" (id, name, slug) VALUES ('original', 'Mưa', 'mua');
      INSERT INTO public."Category" (id, name, slug, "parentId", "updatedAt") VALUES
        ('old', 'Old', 'old', NULL, now()), ('new', 'New', 'new', NULL, now()),
        ('branch', 'Branch', 'branch', 'new', now()), ('leaf', 'Leaf', 'leaf', 'branch', now()),
        ('other', 'Other', 'other', 'new', now());
      INSERT INTO public."Album" (id, title, slug, "updatedAt") VALUES
        ('first', 'First', 'first', now()), ('second', 'Second', 'second', now()),
        ('empty', 'Empty', 'empty', now());
      INSERT INTO public."Image" (id, "albumId", filename, "altText")
        VALUES ('legacy-photo', 'empty', 'legacy.webp', '');
      INSERT INTO public."AlbumCategory" ("albumId", "categoryId", source, depth) VALUES
        ('first', 'leaf', 'manual', 0), ('first', 'other', 'manual', 0),
        ('first', 'old', 'parent', 1), ('first', 'new', 'parent', 3),
        ('second', 'leaf', 'manual', 0), ('second', 'new', 'manual', 0),
        ('empty', 'old', 'parent', 1);
      GRANT SELECT ON public."Album" TO PUBLIC;
      GRANT UPDATE (name) ON public."Tag" TO authenticated;
      GRANT USAGE ON SEQUENCE public."ImageUploadRateLimitEvent_id_seq" TO PUBLIC;
      CREATE TABLE public.unrelated_probe (id bigserial PRIMARY KEY);
      CREATE SCHEMA other_probe;
      ALTER DEFAULT PRIVILEGES IN SCHEMA other_probe GRANT SELECT ON TABLES TO anon;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO PUBLIC;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO PUBLIC;
    `);
    const before = await tableAccess();
    expect(before.filter((row) => row.exposed && !row.rls)).toHaveLength(22);
    expect(before.filter((row) => row.exposed && row.rls)).toHaveLength(6);
    database.deploy(scanMigration);
    const ai = (await tableAccess()).filter((row) =>
      ['AlbumScan', 'AlbumSuggestion'].includes(row.name),
    );
    expect(ai).toHaveLength(2);
    expect(ai.filter((row) => !row.rls || row.exposed)).toEqual([]);
    database.deploy();
  });

  afterAll(async () => {
    try {
      await Promise.all([owner?.end(), admin?.end()]);
    } finally {
      await database?.container.stop();
    }
  });

  it('closes table and column grants while preserving stored data and the migration owner', async () => {
    const tables = await tableAccess();
    expect(tables).toHaveLength(34);
    expect(tables.filter((row) => !row.rls || row.exposed)).toEqual([]);
    const { rows } = await owner.query(`
      SELECT current_user, rolsuper, rolbypassrls, rolcreaterole,
        (SELECT slug FROM public."Tag" WHERE id = 'original') AS preserved
      FROM pg_roles WHERE rolname = current_user
    `);
    expect(rows).toEqual([
      {
        current_user: 'postgres',
        rolsuper: false,
        rolbypassrls: true,
        rolcreaterole: false,
        preserved: 'mua',
      },
    ]);
  });

  it('preserves legacy checkpoints and rolls back link revisions with their changes', async () => {
    const revision = async (id: string) => {
      const { rows } = await owner.query<{ revision: string | null }>(
        'SELECT "classificationRevision" AS revision FROM public."Album" WHERE id = $1',
        [id],
      );
      return rows[0].revision;
    };
    expect(await revision('empty')).toBeNull();
    const { rows } = await owner.query(`
      SELECT "altText", "importAltApplied" FROM public."Image" WHERE id = 'legacy-photo'
    `);
    expect(rows).toEqual([{ altText: '', importAltApplied: false }]);
    await owner.query('BEGIN');
    try {
      await owner.query(`
        INSERT INTO public."AlbumTag" ("albumId", "tagId") VALUES ('empty', 'original')
      `);
      const linked = await revision('empty');
      expect(linked).toEqual(expect.any(String));
      await owner.query(`
        UPDATE public."AlbumTag" SET "albumId" = 'first' WHERE "albumId" = 'empty'
      `);
      expect(await revision('empty')).not.toBe(linked);
      expect(await revision('first')).toEqual(expect.any(String));
    } finally {
      await owner.query('ROLLBACK');
    }
    expect(await revision('empty')).toBeNull();
    expect(await revision('first')).toBeNull();
  });

  it('keeps the revision trigger private and running as the writer', async () => {
    const { rows } = await owner.query(`
      SELECT p.prosecdef AS elevated, bool_or(has_function_privilege(r.oid, p.oid, 'EXECUTE')) AS exposed
      FROM pg_proc p CROSS JOIN pg_roles r
      WHERE p.oid = 'public.bump_album_classification_revision()'::regprocedure
        AND r.rolname IN ('anon', 'authenticated', 'service_role')
      GROUP BY p.prosecdef
    `);
    expect(rows).toEqual([{ elevated: false, exposed: false }]);
  });

  it('repairs stale inherited categories on upgrade without dropping direct choices', async () => {
    const { rows } = await owner.query({
      text: `SELECT "albumId", "categoryId", source, depth FROM public."AlbumCategory"
             ORDER BY "albumId", "categoryId"`,
      rowMode: 'array',
    });
    expect(rows).toEqual([
      ['first', 'branch', 'parent', 1],
      ['first', 'leaf', 'manual', 0],
      ['first', 'new', 'parent', 1],
      ['first', 'other', 'manual', 0],
      ['second', 'branch', 'parent', 1],
      ['second', 'leaf', 'manual', 0],
      ['second', 'new', 'manual', 0],
    ]);
  });

  it('preserves stored settings and completes an older Staff table without replacing its rows', async () => {
    const prisma = new PrismaService({ datasourceUrl: database.url });
    try {
      const legacy = await prisma.staff.findUniqueOrThrow({
        where: { id: 'legacy' },
      });
      expect(legacy).toMatchObject({
        fullName: 'Demo',
        role: 'photographer',
        status: 'active',
        email: null,
      });
      expect(legacy.createdAt).toBeInstanceOf(Date);
      expect(legacy.updatedAt).toBeInstanceOf(Date);
      expect(
        await prisma.siteSettings.findUniqueOrThrow({
          where: { key: 'legacy' },
        }),
      ).toEqual({
        key: 'legacy',
        value: '{"enabled":false}',
        updatedAt: new Date('2026-01-01'),
      });
    } finally {
      await prisma.$disconnect();
    }
  });

  it('lets the backend publish studio rates after restricting SiteSettings', async () => {
    const prisma = new PrismaService({ datasourceUrl: database.url });
    const pricing = new PricingService(prisma);
    const key = 'pricing.thue-studio';
    const published = {
      'phong-vo-cuc': 825000,
      'phong-vo-cuc-hourly': 370000,
      'phong-giay': 415000,
      'phong-giay-hourly': 165000,
    };
    const value = JSON.stringify({
      category: 'thue-studio',
      revision: 'legacy',
      draft: published,
      published,
      publishedAt: null,
      draftSavedAt: null,
    });
    try {
      const before = await prisma.siteSettings.create({ data: { key, value } });
      const live = await pricing.getPublished('thue-studio');
      expect(live.prices).toEqual({
        ...published,
        'phong-makeup': 150000,
        'phong-makeup-hourly': 70000,
      });
      expect(await prisma.siteSettings.findUnique({ where: { key } })).toEqual(
        before,
      );
      const prices = { ...live.prices, 'phong-makeup-hourly': 79000 };
      const draft = await pricing.save(
        'thue-studio',
        { revision: 'legacy', prices, hiddenPackageIds: ['phong-giay'] },
        false,
      );
      expect(await pricing.getPublished('thue-studio')).toEqual(live);
      await pricing.save(
        'thue-studio',
        { revision: draft.revision, prices },
        true,
      );
      expect(await pricing.getPublished('thue-studio')).toMatchObject({
        prices,
        hiddenPackageIds: ['phong-giay'],
      });
    } finally {
      await prisma.$disconnect();
    }
  });

  it.each(['anon', 'authenticated', 'service_role'])(
    'rejects direct reads, writes, truncation and sequence use by %s',
    async (role) => {
      for (const statement of [
        'SELECT * FROM public."Album"',
        'SELECT * FROM public."SiteSettings"',
        'UPDATE public."SiteSettings" SET value = value',
        'SELECT * FROM public._prisma_migrations',
        'SELECT * FROM public."AlbumSuggestion"',
        'SELECT * FROM public."LabelGuidance"',
        'DELETE FROM public."TagExclusion"',
        'SELECT * FROM public."DailyStat"',
        'DELETE FROM public."DailyStat"',
        'SELECT * FROM public."SlugRedirect"',
        'DELETE FROM public."SlugRedirect"',
        'INSERT INTO public."AlbumScan" DEFAULT VALUES',
        "INSERT INTO public.\"Tag\" (id, name, slug) VALUES ('probe', 'demo', 'demo')",
        'UPDATE public."Tag" SET name = \'changed\'',
        'DELETE FROM public."Staff"',
        'TRUNCATE public."AlbumTranslation"',
        'TRUNCATE public."AlbumSuggestion"',
        'SELECT nextval(\'public."ImageUploadRateLimitEvent_id_seq"\')',
      ]) {
        await admin.query('BEGIN');
        try {
          await admin.query('SET LOCAL ROLE ' + role);
          await expect(admin.query(statement)).rejects.toMatchObject({
            code: '42501',
          });
        } finally {
          await admin.query('ROLLBACK');
        }
      }
    },
  );

  it('restricts future tables and sequences only for this owner in public', async () => {
    await owner.query('BEGIN');
    await admin.query('BEGIN');
    try {
      await owner.query(
        'CREATE TABLE public.future_probe (id bigserial PRIMARY KEY)',
      );
      await owner.query('CREATE TABLE other_probe.future_probe (id int)');
      await admin.query('CREATE TABLE public.other_owner_probe (id int)');
      const { rows } = await owner.query(`
        SELECT rolname FROM pg_roles
        WHERE rolname IN ('anon', 'authenticated', 'service_role')
          AND (has_table_privilege(oid, 'public.future_probe',
                'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
            OR has_sequence_privilege(oid, 'public.future_probe_id_seq', 'USAGE, SELECT, UPDATE')
            OR has_sequence_privilege(oid, 'public."ImageUploadRateLimitEvent_id_seq"', 'USAGE, SELECT, UPDATE'))
      `);
      expect(rows).toEqual([]);
      const preserved = await owner.query(`
        SELECT has_table_privilege('anon', 'public.unrelated_probe', 'SELECT')
          AND has_sequence_privilege('anon', 'public.unrelated_probe_id_seq', 'USAGE')
          AND has_table_privilege('anon', 'other_probe.future_probe', 'SELECT')
          AND has_table_privilege('reporting_probe', 'public.future_probe', 'SELECT')
          AND has_table_privilege('reporting_probe', 'public."Album"', 'SELECT')
          AS unchanged
      `);
      expect(preserved.rows).toEqual([{ unchanged: true }]);
      const other = await admin.query(`
        SELECT has_table_privilege('anon', 'public.other_owner_probe', 'INSERT') AS unchanged
      `);
      expect(other.rows).toEqual([{ unchanged: true }]);
      await owner.query(`INSERT INTO public."ImageUploadRateLimitEvent" ("createdByAdminId", "routeScope")
                         VALUES ('fixture', 'upload_url')`);
    } finally {
      await owner.query('ROLLBACK');
      await admin.query('ROLLBACK');
    }
  });

  it('lets Prisma read its protected migration history on a repeat deploy', async () => {
    const history = () =>
      owner.query<{ migration_name: string }>(`
      SELECT migration_name FROM public._prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name
    `);
    const before = await history();
    expect(before.rows).toContainEqual({
      migration_name: '20261220000200_restrict_application_tables',
    });
    database.deploy();
    expect((await history()).rows).toEqual(before.rows);
  });

  it('keeps the Supabase auth hook, subject isolation and append-only audit contract intact', async () => {
    const { container } = database;
    const result = await container.exec([
      'psql',
      '-w',
      '-X',
      '-q',
      '-U',
      container.getUsername(),
      '-d',
      container.getDatabase(),
      '-v',
      'ON_ERROR_STOP=1',
      '-f',
      '/tmp/supabase-rbac.sql',
    ]);
    if (result.exitCode) throw new Error(result.stderr);
    expect(result.exitCode).toBe(0);
  });
});

describe('failed migrations on a disposable upgrade', () => {
  jest.setTimeout(110_000);
  let database: Awaited<ReturnType<typeof startAlbumPostgres>>;
  let owner: Client;

  beforeAll(async () => {
    database = await startAlbumPostgres();
    database.deploy('20261220000200_restrict_application_tables');
    owner = new Client({ connectionString: database.url });
    await owner.connect();
  });

  afterAll(async () => {
    try {
      await owner?.end();
    } finally {
      await database?.container.stop();
    }
  });

  async function expectRollback(directory: string, code: string) {
    const sql = readFileSync(
      resolve(__dirname, '../prisma/migrations', directory, 'migration.sql'),
      'utf8',
    );
    try {
      await expect(owner.query(sql)).rejects.toMatchObject({ code });
    } finally {
      await owner.query('ROLLBACK');
    }
  }

  it('stops on a legacy cycle and keeps the original links intact', async () => {
    await owner.query(`
      INSERT INTO public."Category" (id, name, slug, "parentId", "updatedAt") VALUES
        ('a', 'A', 'a', 'b', now()), ('b', 'B', 'b', 'a', now());
      INSERT INTO public."Album" (id, title, slug, "updatedAt") VALUES ('demo', 'Demo', 'demo', now());
      INSERT INTO public."AlbumCategory" ("albumId","categoryId") VALUES ('demo', 'a');
    `);
    await expectRollback('20261220000300_repair_inherited_categories', 'P0001');
    const result = await owner.query(
      'SELECT "categoryId", source FROM public."AlbumCategory"',
    );
    expect(result.rows).toEqual([{ categoryId: 'a', source: 'manual' }]);
  });

  it.each([
    [
      'a non-text settings value',
      'CREATE TABLE public."SiteSettings" (key text PRIMARY KEY, value jsonb NOT NULL)',
    ],
    [
      'a missing settings key constraint',
      'CREATE TABLE public."SiteSettings" (key text NOT NULL, value text NOT NULL)',
    ],
    [
      'a nullable required name',
      'CREATE TABLE public."Staff" (id text PRIMARY KEY, "fullName" text)',
    ],
    [
      'a misleading email index',
      `
      CREATE TABLE public."Staff" (id text PRIMARY KEY, "fullName" text NOT NULL, email text);
      CREATE INDEX "Staff_email_key" ON public."Staff" (email)
    `,
    ],
    [
      'a date-only settings timestamp',
      'CREATE TABLE public."SiteSettings" (key text PRIMARY KEY, value text NOT NULL, "updatedAt" date NOT NULL)',
    ],
  ])(
    'refuses to certify an incompatible legacy schema with %s',
    async (_, setup) => {
      await owner.query(setup);
      try {
        await expectRollback(
          '20261220000400_restore_staff_and_site_settings',
          'P0001',
        );
      } finally {
        await owner.query(
          'DROP TABLE IF EXISTS public."SiteSettings", public."Staff"',
        );
      }
    },
  );

  it('accepts legacy tables with time zones without shifting stored times', async () => {
    const savedAt = new Date('2026-01-01T17:30:00.123Z');
    const prisma = new PrismaService({ datasourceUrl: database.url });
    await owner.query(`
      CREATE TABLE public."Staff" (
        id text PRIMARY KEY, "fullName" text NOT NULL, phone text, email text UNIQUE,
        "avatarUrl" text, role text NOT NULL DEFAULT 'photographer',
        status text NOT NULL DEFAULT 'active', note text,
        "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" timestamptz(3) NOT NULL
      );
      CREATE TABLE public."SiteSettings" (
        key text PRIMARY KEY, value text NOT NULL, "updatedAt" timestamptz(3) NOT NULL
      );
      INSERT INTO public."Staff" (id, "fullName", "createdAt", "updatedAt")
        VALUES ('legacy', 'Demo', '${savedAt.toISOString()}', '${savedAt.toISOString()}');
      INSERT INTO public."SiteSettings" VALUES ('legacy', '{}', '${savedAt.toISOString()}');
    `);
    try {
      await owner.query(
        readFileSync(
          resolve(
            __dirname,
            '../prisma/migrations/20261220000400_restore_staff_and_site_settings/migration.sql',
          ),
          'utf8',
        ),
      );
      const where = { key: 'legacy' };
      expect(
        await prisma.staff.findUniqueOrThrow({ where: { id: 'legacy' } }),
      ).toMatchObject({ createdAt: savedAt, updatedAt: savedAt });
      expect(
        await prisma.siteSettings.findUniqueOrThrow({ where }),
      ).toMatchObject({ value: '{}', updatedAt: savedAt });
      const start = Date.now();
      await prisma.siteSettings.update({ where, data: { value: '[]' } });
      const saved = await prisma.siteSettings.findUniqueOrThrow({ where });
      expect(saved.value).toBe('[]');
      expect(Math.abs(saved.updatedAt.getTime() - start)).toBeLessThan(60_000);
    } finally {
      await owner.query('ROLLBACK');
      await prisma.$disconnect();
      await owner.query('DROP TABLE public."SiteSettings", public."Staff"');
    }
  });

  it('undoes new tables and columns if legacy staff emails collide', async () => {
    await owner.query(`
      CREATE TABLE public."Staff" (id text PRIMARY KEY, "fullName" text NOT NULL, email text);
      INSERT INTO public."Staff" VALUES ('a', 'A', 'demo@example.test'), ('b', 'B', 'demo@example.test');
    `);
    await expectRollback(
      '20261220000400_restore_staff_and_site_settings',
      '23505',
    );
    const { rows } = await owner.query(`
      SELECT to_regclass('public."SiteSettings"') IS NULL AS absent,
        (SELECT count(*)::int FROM public."Staff") AS preserved,
        (SELECT count(*)::int FROM pg_attribute WHERE attrelid='public."Staff"'::regclass
          AND attnum > 0 AND NOT attisdropped) AS columns
    `);
    expect(rows).toEqual([{ absent: true, preserved: 2, columns: 3 }]);
  });
});

describe('application tables on a fresh PostgreSQL 17 installation', () => {
  jest.setTimeout(110_000);
  let database: Awaited<ReturnType<typeof startAlbumPostgres>>;
  let db: PrismaService;

  beforeAll(async () => {
    database = await startAlbumPostgres();
    database.deploy();
    db = new PrismaService({ datasourceUrl: database.url });
  });

  afterAll(async () => {
    try {
      await db?.$disconnect();
    } finally {
      await database?.container.stop();
    }
  });

  it('supports staff CRUD, defaults, indexing and unique email', async () => {
    const data = { fullName: 'Fixture', email: 'fixture@example.test' };
    const person = await db.staff.create({ data });
    expect(person).toMatchObject({
      ...data,
      role: 'photographer',
      status: 'active',
      avatarUrl: null,
      note: null,
      phone: null,
    });
    expect(person.createdAt).toBeInstanceOf(Date);
    expect(person.updatedAt).toBeInstanceOf(Date);
    await expect(db.staff.create({ data })).rejects.toMatchObject({
      code: 'P2002',
    });
    const where = { id: person.id };
    await db.staff.update({ where, data: { role: 'makeup_artist' } });
    expect(await db.staff.findUniqueOrThrow({ where })).toMatchObject({
      role: 'makeup_artist',
    });
    await db.staff.delete({ where });
    expect(await db.staff.count()).toBe(0);
    expect(
      await db.$queryRaw`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'Staff'
        AND indexname = 'Staff_role_status_idx'
    `,
    ).toHaveLength(1);
  });

  it('saves and edits the first pricing draft before any settings exist', async () => {
    const pricing = new PricingService(db);
    const current = await pricing.getPublished('thue-studio');
    expect(current.prices['phong-makeup']).toBe(150000);
    const prices = { ...current.prices, 'phong-makeup': 175000 };
    const saved = await pricing.save(
      'thue-studio',
      { revision: 'initial', prices },
      false,
    );
    expect(await pricing.getPublished('thue-studio')).toEqual(current);
    await pricing.save(
      'thue-studio',
      { revision: saved.revision, prices },
      true,
    );
    expect(await pricing.getPublished('thue-studio')).toMatchObject({ prices });
    await db.siteSettings.delete({ where: { key: 'pricing.thue-studio' } });
    expect(await pricing.getPublished('thue-studio')).toEqual(current);
  });

  it('enables RLS and denies direct Data API grants on both tables', async () => {
    expect(
      await db.$queryRaw`
      SELECT c.relname::text AS name FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('Staff', 'SiteSettings')
        AND c.relrowsecurity AND NOT EXISTS (
          SELECT FROM pg_roles r WHERE r.rolname IN ('anon', 'authenticated', 'service_role')
            AND has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
        )
      ORDER BY c.relname
    `,
    ).toEqual([{ name: 'SiteSettings' }, { name: 'Staff' }]);
  });
});
