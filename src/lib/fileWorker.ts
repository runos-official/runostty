import fs from 'fs';
import path from 'path';

/**
 * Reads one directory or one file, as a process of its own. userFiles.ts starts it with the uid and
 * gid of the target user, so the kernel decides what it may read.
 *
 *   fileWorker list <directory>
 *   fileWorker read <file> <largest size in bytes>
 *
 * It writes one line of JSON to stdout, and for a file its bytes after that line. It imports only
 * what Node.js brings along: the tests start this file as it is, without a build.
 */
const [, , operation, target, limit] = process.argv;

function reply(header: object, body?: Buffer): void {
  process.stdout.write(JSON.stringify(header) + '\n');
  if (body) process.stdout.write(body);
}

function list(): void {
  if (!fs.statSync(target).isDirectory()) return reply({ error: 'NOT_A_DIRECTORY' });
  const items = fs.readdirSync(target, { withFileTypes: true }).map((entry) => {
    const item = { name: entry.name, type: entry.isDirectory() ? 'dir' : 'file' };
    try {
      const stat = fs.statSync(path.join(target, entry.name));
      return { ...item, size: stat.size, modified: stat.mtime.toISOString() };
    } catch {
      return { ...item, size: 0, modified: null };
    }
  });
  reply({ items });
}

function read(): void {
  const stat = fs.statSync(target);
  if (stat.isDirectory()) return reply({ error: 'IS_A_DIRECTORY' });
  if (!stat.isFile()) return reply({ error: 'NOT_A_FILE' });
  if (stat.size > Number(limit)) return reply({ error: 'TOO_LARGE' });
  reply({}, fs.readFileSync(target));
}

try {
  if (operation === 'list') list();
  else read();
} catch (err: unknown) {
  reply({ error: (err as NodeJS.ErrnoException).code ?? 'UNKNOWN' });
}
