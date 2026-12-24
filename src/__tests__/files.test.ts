import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AppEnv } from '../lib/types';

const { user, logged, started, fake } = vi.hoisted(() => ({
  user: { uid: process.getuid!(), gid: process.getgid!(), home: '' },
  logged: [] as unknown[][],
  started: [] as { uid?: number; gid?: number; env?: object }[],
  fake: { reply: '' },
}));

// The routes are the real ones. Only the pass check is replaced: it names the user of the test.
vi.mock('../lib/auth', () => ({
  authMiddleware: createMiddleware<AppEnv>(async (c, next) => {
    c.set('userCfg', user);
    c.set('userName', 'dev');
    await next();
  }),
}));
vi.mock('../lib/logger', () => {
  const write = (...args: unknown[]) => void logged.push(args);
  return { logger: { info: write, warn: write, error: write } };
});
// The real call, with a note of the options of each process. A case can set the reply itself.
vi.mock('child_process', async (original) => {
  const actual = await original<typeof import('child_process')>();
  const execFile = (...args: Parameters<typeof actual.execFile>) => {
    started.push(args[2] as (typeof started)[number]);
    if (fake.reply) {
      const done = args[3] as unknown as (err: null, stdout: Buffer) => void;
      setImmediate(() => done(null, Buffer.from(fake.reply)));
      return;
    }
    return actual.execFile(...args);
  };
  return { ...actual, execFile, default: { ...actual, execFile } };
});

import filesApp from '../lib/files';

describe('files routes', () => {
  let tmpDir: string;
  let app: Hono<AppEnv>;

  beforeAll(() => {
    tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'files-')));
    fs.writeFileSync(path.join(tmpDir, 'hello.txt'), 'Hello, World!');
    fs.writeFileSync(path.join(tmpDir, 'data.json'), '{"key":"value"}');
    fs.mkdirSync(path.join(tmpDir, 'subdir'));
    fs.writeFileSync(path.join(tmpDir, 'subdir', 'nested.txt'), 'nested content');
    fs.writeFileSync(path.join(tmpDir, 'binary.bin'), Buffer.from([0, 10, 255, 10, 0]));
    user.home = tmpDir;
    app = filesApp;
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true });
  });

  beforeEach(() => {
    logged.length = 0;
    started.length = 0;
    fake.reply = '';
  });

  describe('GET /files', () => {
    it('lists the home directory by default', async () => {
      const res = await app.request('/files');
      expect(res.status).toBe(200);
      const body = await res.json();
      const names = body.map((e: { name: string }) => e.name).sort();
      expect(names).toEqual(['binary.bin', 'data.json', 'hello.txt', 'subdir']);
    });

    it('returns type and size for each entry', async () => {
      const res = await app.request('/files');
      const body = await res.json();
      const file = body.find((e: { name: string }) => e.name === 'hello.txt');
      expect(file.type).toBe('file');
      expect(file.size).toBe(13); // "Hello, World!" = 13 bytes
      expect(file.modified).toBeTruthy();

      const dir = body.find((e: { name: string }) => e.name === 'subdir');
      expect(dir.type).toBe('dir');
    });

    it('lists a subdirectory', async () => {
      const res = await app.request(`/files?dir=${tmpDir}/subdir`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toHaveLength(1);
      expect(body[0].name).toBe('nested.txt');
    });

    it('returns 404 for non-existent directory', async () => {
      const res = await app.request(`/files?dir=${tmpDir}/nope`);
      expect(res.status).toBe(404);
    });

    it('returns 403 for path traversal attempt', async () => {
      const res = await app.request(`/files?dir=${tmpDir}/../../etc`);
      expect(res.status).toBe(403);
    });

    it('returns 400 when dir is a file', async () => {
      const res = await app.request(`/files?dir=${tmpDir}/hello.txt`);
      expect(res.status).toBe(400);
    });
  });

  describe('GET /files/content', () => {
    it('returns file contents', async () => {
      const res = await app.request(`/files/content?path=${tmpDir}/hello.txt`);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toBe('Hello, World!');
    });

    it('returns 400 when path is missing', async () => {
      const res = await app.request('/files/content');
      expect(res.status).toBe(400);
    });

    it('returns 404 for non-existent file', async () => {
      const res = await app.request(`/files/content?path=${tmpDir}/nope.txt`);
      expect(res.status).toBe(404);
    });

    it('returns 403 for path traversal attempt', async () => {
      const res = await app.request(`/files/content?path=${tmpDir}/../../etc/passwd`);
      expect(res.status).toBe(403);
    });

    it('returns 400 when path is a directory', async () => {
      const res = await app.request(`/files/content?path=${tmpDir}/subdir`);
      expect(res.status).toBe(400);
    });
  });

  it('keeps every byte of a binary file and names its length', async () => {
    const res = await app.request(`/files/content?path=${tmpDir}/binary.bin`);
    expect(res.headers.get('content-length')).toBe('5');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0, 10, 255, 10, 0]);
  });

  it('answers 413 for a file over the limit', async () => {
    const big = path.join(tmpDir, 'subdir', 'big.bin');
    fs.writeFileSync(big, '');
    fs.truncateSync(big, 50 * 1024 * 1024 + 1);
    const res = await app.request(`/files/content?path=${big}`);
    fs.rmSync(big);
    expect(res.status).toBe(413);
  });

  it('answers 400 for a named pipe, without waiting for a writer', async () => {
    const pipe = path.join(tmpDir, 'subdir', 'pipe');
    execFileSync('mkfifo', [pipe]);
    const res = await app.request(`/files/content?path=${pipe}`);
    fs.rmSync(pipe);
    expect(res.status).toBe(400);
  });

  it.each(['/files?dir=%00', '/files/content?path=%00'])(
    'answers 404 for a name that no file can have: %s',
    async (address) => {
      expect((await app.request(address)).status).toBe(404);
    },
  );

  it.each(['/files', '/files/content?path=hello.txt'])(
    'answers 500 for a reply that it cannot read, and goes on: %s',
    async (address) => {
      fake.reply = 'no JSON\n';
      expect((await app.request(address)).status).toBe(500);
      expect(logged).toHaveLength(1);
      fake.reply = '';
      expect((await app.request(address)).status).toBe(200);
    },
  );

  it.each(['/files', '/files/content?path=hello.txt'])(
    'reads in a process of the target user, with an empty environment: %s',
    async (address) => {
      expect((await app.request(address)).status).toBe(200);
      expect(started).toEqual([expect.objectContaining({ uid: user.uid, gid: user.gid, env: {} })]);
    },
  );

  // Root can read everything, so this case needs an ordinary user.
  describe.skipIf(process.getuid!() === 0)('what the target user may not read', () => {
    const closed = () => path.join(tmpDir, 'subdir', 'closed');

    beforeAll(() => {
      fs.mkdirSync(closed());
      fs.writeFileSync(path.join(tmpDir, 'subdir', 'closed.txt'), 'x', { mode: 0o000 });
      fs.chmodSync(closed(), 0o000);
    });
    afterAll(() => {
      fs.rmdirSync(closed());
      fs.rmSync(path.join(tmpDir, 'subdir', 'closed.txt'));
    });

    it.each(['/files?dir=subdir/closed', '/files/content?path=subdir/closed.txt'])(
      'answers 403: %s',
      async (address) => {
        const res = await app.request(address);
        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ error: 'Permission denied' });
      },
    );

    it('answers the same for a name inside a closed directory, there or not', async () => {
      const res = await app.request('/files/content?path=subdir/closed/nope.txt');
      expect(res.status).toBe(403);
    });
  });
});
