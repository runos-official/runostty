import { execFile } from 'child_process';
import path from 'path';
import type { UserConfig } from './users';

/** Maximum file size for content reads (50MB). */
export const MAX_FILE_SIZE = 50 * 1024 * 1024;

/** Room for the line of JSON in front of a file, and for the list of a very large directory. */
const MAX_REPLY_SIZE = MAX_FILE_SIZE + 1024 * 1024;

/** A read that takes longer is stopped. */
const READ_TIMEOUT_MS = 30_000;

/** The compiled file beside this one, or the source when the tests run. */
const WORKER = path.join(__dirname, `fileWorker${path.extname(__filename)}`);

export interface DirectoryItem {
  name: string;
  type: 'dir' | 'file';
  size: number;
  modified: string | null;
}

interface Header {
  /** A code of the worker, or the code of the system call that failed. */
  error?: string;
  items?: DirectoryItem[];
}

interface Reply {
  header: Header;
  body: Buffer;
}

const failed = (error: string): Reply => ({ header: { error }, body: Buffer.alloc(0) });

/** The line of JSON and the bytes after it. A reply that cannot be read is a failed read. */
function parse(stdout: Buffer): Reply {
  const end = stdout.indexOf('\n');
  try {
    const header = JSON.parse(stdout.subarray(0, end).toString('utf8')) as Header;
    return { header, body: stdout.subarray(end + 1) };
  } catch {
    return failed('NO_REPLY');
  }
}

/**
 * Runs the worker with the uid and gid of the target user, like the terminal and the download.
 * It never rejects: a read that does not work resolves with its code.
 */
function run(user: UserConfig, args: string[]): Promise<Reply> {
  return new Promise((resolve) => {
    try {
      execFile(
        process.execPath,
        [WORKER, ...args],
        {
          uid: user.uid,
          gid: user.gid,
          cwd: '/',
          env: {},
          encoding: 'buffer',
          maxBuffer: MAX_REPLY_SIZE,
          timeout: READ_TIMEOUT_MS,
          killSignal: 'SIGKILL',
        },
        (err, stdout) => {
          if (!err) return resolve(parse(stdout));
          resolve(failed(err.killed ? 'STOPPED' : String(err.code ?? 'NO_REPLY')));
        },
      );
    } catch (err: unknown) {
      // Node.js refuses a path with a NUL byte before it starts the process.
      resolve(failed((err as NodeJS.ErrnoException).code ?? 'NOT_STARTED'));
    }
  });
}

/** The entries of a directory, as the target user sees them. */
export async function listDirectory(
  user: UserConfig,
  dir: string,
): Promise<{ items: DirectoryItem[] } | { error: string }> {
  const { header } = await run(user, ['list', dir]);
  return header.items ? { items: header.items } : { error: header.error ?? 'NO_REPLY' };
}

/** The bytes of a file, read as the target user. */
export async function readFile(
  user: UserConfig,
  file: string,
): Promise<{ content: Buffer } | { error: string }> {
  const { header, body } = await run(user, ['read', file, String(MAX_FILE_SIZE)]);
  return header.error ? { error: header.error } : { content: body };
}
