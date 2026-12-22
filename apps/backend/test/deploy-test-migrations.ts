import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

export function deployTestMigrations(url: string, through?: string) {
  // Keep Prisma's implicit dotenv discovery outside any project directory.
  const dir = mkdtempSync(join(tmpdir(), 'ndt-prisma-test-'));
  try {
    const prisma = resolve(__dirname, '../prisma');
    copyFileSync(join(prisma, 'schema.prisma'), join(dir, 'schema.prisma'));
    cpSync(join(prisma, 'migrations'), join(dir, 'migrations'), {
      recursive: true,
      filter: (src) =>
        !through || !/^\d{14}_/.test(basename(src)) || basename(src) <= through,
    });
    execFileSync(
      process.execPath,
      [
        require.resolve('prisma/build/index.js'),
        'migrate',
        'deploy',
        '--schema',
        'schema.prisma',
      ],
      {
        cwd: dir,
        timeout: 60000,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          CHECKPOINT_DISABLE: '1',
          PRISMA_HIDE_UPDATE_MESSAGE: 'true',
          DATABASE_URL: url,
          DIRECT_URL: url,
        },
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
