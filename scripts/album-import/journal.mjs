import { link, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const FORBIDDEN_KEY =
    /^(?:access_?token|refresh_?token|token|api_?key|authorization|upload_?url|presigned_?url)$/i;

export function assertJournalSafe(value, path = '$') {
    if (!value || typeof value !== 'object') return value;
    for (const [key, child] of Object.entries(value)) {
        if (FORBIDDEN_KEY.test(key)) {
            throw new Error(`journal contains forbidden secret material at ${path}.${key}`);
        }
        assertJournalSafe(child, `${path}.${key}`);
    }
    return value;
}

// Windows can briefly block replacing a just-linked file. Retry only the
// atomic rename of the completed checkpoint, never the API operation.
async function replaceJournal(temporary, path) {
    const waits = [25, 50, 100, 200, 400, 800, 1600, 2000];
    for (let attempt = 0; ; attempt++) {
        try {
            return await rename(temporary, path);
        } catch (error) {
            if (attempt >= waits.length || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) {
                throw error;
            }
            await delay(waits[attempt]);
        }
    }
}

export async function saveJournal(path, journal, { createOnly = false } = {}) {
    assertJournalSafe(journal);
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    const file = await open(temporary, 'wx', 0o600);
    let moved = false;
    try {
        try {
            await file.writeFile(`${JSON.stringify(journal, null, 2)}\n`, 'utf8');
        } finally {
            await file.close();
        }
        if (createOnly) {
            // Publish the first complete checkpoint without overwriting a competing run.
            await link(temporary, path);
        } else {
            await replaceJournal(temporary, path);
            moved = true;
        }
    } finally {
        if (!moved) await unlink(temporary);
    }
}

export async function loadJournal(path, fallback = null) {
    try {
        const journal = JSON.parse(await readFile(path, 'utf8'));
        assertJournalSafe(journal);
        return journal;
    } catch (error) {
        if (error?.code === 'ENOENT') return fallback;
        throw error;
    }
}
