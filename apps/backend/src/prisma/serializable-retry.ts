import { setTimeout } from 'node:timers/promises';

export const SERIALIZABLE_MAX_ATTEMPTS = 3;

function isWriteConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, meta } = error as { code?: string; meta?: { code?: string } };
  // Prisma exposes PostgreSQL's SQLSTATE directly for raw locking queries.
  return (
    code === 'P2034' ||
    (code === 'P2010' && (meta?.code === '40001' || meta?.code === '40P01'))
  );
}

export async function runSerializableWithRetry<T>(
  operation: () => Promise<T>,
  isAdditionalRetryable: (error: unknown) => boolean = () => false,
): Promise<T> {
  for (let attempt = 1; attempt <= SERIALIZABLE_MAX_ATTEMPTS; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (
        (!isWriteConflict(error) && !isAdditionalRetryable(error)) ||
        attempt === SERIALIZABLE_MAX_ATTEMPTS
      ) {
        throw error;
      }
      // Retrying at once would run into the same write before it has finished.
      // The random part keeps two losers from meeting again.
      await setTimeout(25 * attempt * (1 + Math.random()));
    }
  }

  throw new Error('Serializable retry exhausted');
}
