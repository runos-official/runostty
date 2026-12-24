import { Hono } from 'hono';
import path from 'path';
import { authMiddleware } from './auth';
import { safePath } from './pathguard';
import { logger } from './logger';
import { listDirectory, readFile } from './userFiles';
import type { AppEnv } from './types';

/** Extension-to-MIME-type mapping for common file types. */
const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.ts': 'application/typescript',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.sh': 'text/x-shellscript',
  '.py': 'text/x-python',
  '.go': 'text/x-go',
  '.rs': 'text/x-rust',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
};

/** Returns the MIME type for a file based on its extension, defaulting to octet-stream. */
function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

/** The answer for a read that did not work. Null for a fault that belongs in the log. */
function refusal(
  code: string,
  what: 'Directory' | 'File',
): { error: string; status: 400 | 403 | 404 | 413 } | null {
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      return { error: 'Permission denied', status: 403 };
    case 'ENOENT':
    case 'ENOTDIR':
    case 'ELOOP':
    case 'ENAMETOOLONG':
    case 'ERR_INVALID_ARG_VALUE':
      return { error: `${what} not found`, status: 404 };
    case 'NOT_A_DIRECTORY':
      return { error: 'Path is not a directory', status: 400 };
    case 'IS_A_DIRECTORY':
      return { error: 'Path is a directory, use /files endpoint', status: 400 };
    case 'NOT_A_FILE':
      return { error: 'Path is not a regular file', status: 400 };
    case 'TOO_LARGE':
      return { error: 'File too large (max 50MB)', status: 413 };
    default:
      return null;
  }
}

const app = new Hono<AppEnv>();

/**
 * GET /files — Lists directory contents within the user's home directory.
 * Returns JSON array of entries with name, type, size, and modified timestamp.
 * The read runs with the rights of the target user (userFiles.ts).
 */
app.get('/files', authMiddleware, async (c) => {
  const userCfg = c.get('userCfg');
  const dir = c.req.query('dir') || userCfg.home;

  const resolved = safePath(dir, userCfg.home);
  if (!resolved) {
    return c.json({ error: 'Forbidden: path outside allowed directory' }, 403);
  }

  const read = await listDirectory(userCfg, resolved);
  if ('error' in read) {
    const refused = refusal(read.error, 'Directory');
    if (refused) return c.json({ error: refused.error }, refused.status);
    logger.error({ dir: resolved, error: read.error }, 'Failed to read directory');
    return c.json({ error: 'Failed to read directory' }, 500);
  }

  return c.json(read.items);
});

/**
 * GET /files/content — Returns the content of a file within the user's home directory.
 * Sets appropriate Content-Type based on file extension. Rejects files over 50MB.
 * The read runs with the rights of the target user (userFiles.ts).
 */
app.get('/files/content', authMiddleware, async (c) => {
  const userCfg = c.get('userCfg');
  const filePath = c.req.query('path');

  if (!filePath) {
    return c.json({ error: 'Missing path parameter' }, 400);
  }

  const resolved = safePath(filePath, userCfg.home);
  if (!resolved) {
    return c.json({ error: 'Forbidden: path outside allowed directory' }, 403);
  }

  const read = await readFile(userCfg, resolved);
  if ('error' in read) {
    const refused = refusal(read.error, 'File');
    if (refused) return c.json({ error: refused.error }, refused.status);
    logger.error({ path: resolved, error: read.error }, 'Failed to read file');
    return c.json({ error: 'Failed to read file' }, 500);
  }

  const mimeType = getMimeType(resolved);

  return new Response(new Uint8Array(read.content), {
    headers: {
      'Content-Type': mimeType,
      'Content-Length': read.content.length.toString(),
    },
  });
});

export default app;
