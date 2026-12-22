import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { Client } from 'pg';
import { deployTestMigrations } from './deploy-test-migrations';

export const galleryBaseline =
  '20261121000200_seed_gallery_category_translations';
export const scanMigration = '20261220000100_album_suggestion_review';

export async function startAlbumPostgres() {
  const container = await new PostgreSqlContainer('postgres:17-alpine')
    .withLabels({ 'ndt.test': 'album-scans' })
    .withPassword(randomUUID())
    .withCopyFilesToContainer([
      {
        source: resolve(__dirname, 'supabase-rbac.sql'),
        target: '/tmp/supabase-rbac.sql',
      },
    ])
    .start();
  const admin = new Client({ connectionString: container.getConnectionUri() });
  const owner = new URL(container.getConnectionUri());
  owner.username = 'postgres';
  owner.password = randomUUID();
  try {
    await admin.connect();
    // Only the isolated fixture administrator bootstraps roles. Prisma and
    // the HTTP application both use the same non-superuser database owner.
    await admin.query(`
      CREATE ROLE postgres LOGIN NOSUPERUSER BYPASSRLS CREATEROLE PASSWORD '${owner.password}';
      ALTER DATABASE test OWNER TO postgres;
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE supabase_auth_admin;
      CREATE ROLE service_role BYPASSRLS;
      CREATE ROLE reporting_probe;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (
        id uuid PRIMARY KEY, instance_id uuid, aud text, role text, email text,
        encrypted_password text, created_at timestamptz, updated_at timestamptz
      );
      GRANT USAGE ON SCHEMA auth TO postgres;
      GRANT REFERENCES ON TABLE auth.users TO postgres;
      ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
        GRANT ALL ON TABLES TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
        GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
        GRANT SELECT ON TABLES TO reporting_probe;
    `);
    return {
      container,
      url: owner.toString(),
      deploy: (through?: string) =>
        deployTestMigrations(owner.toString(), through),
    };
  } catch (error) {
    await container.stop();
    throw error;
  } finally {
    await admin.end();
  }
}
