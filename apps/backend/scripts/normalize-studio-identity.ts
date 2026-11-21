import { Prisma, PrismaClient } from '@prisma/client';
import { contentTables, identifier, translationFields } from '../src/content-translations/translation-fields';

const studioName = /\b(?:(?:Nguyễn\s+Đình\s+Thịnh|Nguyen\s+Dinh\s+Thinh)\s+Studio|NDT\s+Studio)\b/giu;
const uppercaseWordmark = /(?<![\w./@-])NDTSTUDIO(?![\w.-])/g;
const personalName = /\b(?:Nguyễn\s+Đình\s+Thịnh|Nguyen\s+Dinh\s+Thinh)\b/giu;

export function normalizeStudioCopy(original: string): string {
  const normalized = original.normalize('NFC');
  const updated = normalized
    .replace(studioName, 'NDTStudio')
    .replace(uppercaseWordmark, 'NDTStudio')
    .replace(personalName, 'NDT');
  return updated === normalized ? original : updated;
}

const editableTables = [
  ...Object.entries(contentTables).flatMap(([resource, table]) => {
    const fields = translationFields[resource as keyof typeof translationFields];
    return [
      { name: table.base, keys: ['id'], fields },
      { name: table.translation, keys: [table.foreignKey, 'locale'], fields },
    ];
  }),
];

export async function normalizeStoredStudioCopy(prisma: PrismaClient, apply: boolean) {
  return prisma.$transaction(async tx => {
    const changes = [];
    // Older databases can have gallery tables without the staff feature.
    const [staff] = await tx.$queryRaw<{ present: boolean }[]>`
      SELECT to_regclass('"Staff"') IS NOT NULL AS present
    `;
    const tables = staff.present
      ? [...editableTables, { name: 'Staff', keys: ['id'], fields: ['fullName', 'note'] }]
      : editableTables;
    for (const table of tables) {
      const columns = [...table.keys, ...table.fields].map(identifier);
      const rows = await tx.$queryRaw<Record<string, string | null>[]>`
        SELECT ${Prisma.join(columns)} FROM ${identifier(table.name)}
        ORDER BY ${Prisma.join(table.keys.map(identifier))}
      `;

      for (const row of rows) {
        const key = Object.fromEntries(table.keys.map(field => [field, row[field]]));
        const fields = table.fields.flatMap(field => {
          const before = row[field];
          if (!before) return [];
          const after = normalizeStudioCopy(before);
          return before === after ? [] : [{ field, before, after }];
        });
        if (fields.length === 0) continue;
        changes.push({ table: table.name, key, fields });
        if (apply) {
          const assignments = fields.map(({ field, after }) => Prisma.sql`${identifier(field)} = ${after}`);
          const conditions = Object.entries(key).map(([field, value]) => Prisma.sql`${identifier(field)} = ${value}`);
          await tx.$executeRaw`
            UPDATE ${identifier(table.name)} SET ${Prisma.join(assignments)}
            WHERE ${Prisma.join(conditions, ' AND ')}
          `;
        }
      }
    }
    return changes;
  }, {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    timeout: 120_000,
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && !['--preview', '--apply'].includes(args[0]))) {
    throw new Error('Usage: tsx scripts/normalize-studio-identity.ts [--preview | --apply]');
  }
  const apply = args[0] === '--apply';
  const prisma = new PrismaClient();
  try {
    const changes = await normalizeStoredStudioCopy(prisma, apply);
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'preview', changes }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  void main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
