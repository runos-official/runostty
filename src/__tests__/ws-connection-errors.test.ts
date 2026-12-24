import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrivateKey } from 'crypto';
import fs from 'fs';
import type { Server } from 'http';
import { connect, type AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { WebSocket } from 'ws';
import { signPass } from '../lib/pass/pass';

const { logged, servers } = vi.hoisted(() => ({
  logged: [] as unknown[][],
  servers: [] as unknown[],
}));

vi.mock('../lib/logger', () => {
  const write = (...args: unknown[]) => void logged.push(args);
  return { logger: { info: write, warn: write, error: write } };
});
// The shell of this test gives back what it gets. No process has its pid, so nothing is ended.
vi.mock('node-pty', () => ({
  spawn: () => {
    let show = (_data: string) => {};
    return {
      pid: 2 ** 30,
      onData: (listener: typeof show) => (show = listener),
      onExit: () => {},
      write: (data: string) => show(data),
      resize: () => {},
    };
  },
}));
vi.mock('../lib/users', () => ({
  resolveUser: () => ({ uid: process.getuid!(), gid: process.getgid!(), home: os.tmpdir() }),
}));
vi.mock('@hono/node-server', async (original) => {
  const actual = await original<typeof import('@hono/node-server')>();
  return {
    ...actual,
    serve: (...args: Parameters<typeof actual.serve>) => {
      const server = actual.serve(...args);
      servers.push(server);
      return server;
    },
  };
});

const vectors = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../lib/pass/testdata/passes.json'), 'utf8'),
) as { kid: string; publicKeyB64url: string; privateKeySeedB64url: string };
const privateKeyPem = createPrivateKey({
  key: Buffer.concat([
    Buffer.from('302e020100300506032b657004220420', 'hex'),
    Buffer.from(vectors.privateKeySeedB64url, 'base64url'),
  ]),
  format: 'der',
  type: 'pkcs8',
})
  .export({ format: 'pem', type: 'pkcs8' })
  .toString();
const workspace = { svc: 'runostty-test', uid: 'Test0UidRawCase1234567890abc' };

let passes = 0;
function terminalProtocols(): string[] {
  const now = Math.floor(Date.now() / 1000);
  const pass = signPass(
    {
      v: 1,
      kid: vectors.kid,
      jti: (passes++).toString(16).padStart(32, '0'),
      iat: now - 5,
      exp: now + 50,
      aid: 'aaaaa',
      cid: 'itest',
      sub: workspace.uid,
      kind: 'ws.terminal',
      org: 'https://console.runos.com',
      ws: { ...workspace, user: 'dev', dir: '/home/dev', cmd: '' },
    },
    privateKeyPem,
  );
  return ['runos.tty.v1', `runos.pass.${pass}`];
}

describe('an error on a WebSocket', () => {
  let server: Server;
  let dir: string;
  const uncaught: unknown[] = [];
  const onUncaught = (error: unknown) => void uncaught.push(error);
  const uncaughtBefore = process.listeners('uncaughtException');
  const signals = ['SIGTERM', 'SIGINT'] as const;
  const listenersBefore = signals.map((signal) => process.listeners(signal));

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runostty-'));
    const keys = path.join(dir, 'gate-keys');
    fs.writeFileSync(keys, `${vectors.kid}=${vectors.publicKeyB64url}\n`);
    vi.stubEnv('PORT', '0');
    vi.stubEnv('GATE_KEYS_FILE', keys);
    vi.stubEnv('RUNOS_WORKSPACE_SVC', workspace.svc);
    vi.stubEnv('RUNOS_WORKSPACE_UID', workspace.uid);
    await import('../server');
    server = servers[0] as Server;
    if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
    // This test looks at uncaught errors itself, in place of the test runner.
    process.removeAllListeners('uncaughtException');
    process.on('uncaughtException', onUncaught);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    signals.forEach((signal, i) => {
      for (const listener of process.listeners(signal)) {
        if (!listenersBefore[i].includes(listener)) process.off(signal, listener);
      }
    });
    await new Promise((resolve) => server.close(resolve));
    process.off('uncaughtException', onUncaught);
    for (const listener of uncaughtBefore) process.on('uncaughtException', listener);
    fs.rmSync(dir, { recursive: true });
  });

  beforeEach(() => {
    logged.length = 0;
    uncaught.length = 0;
  });

  const terminals: WebSocket[] = [];
  afterEach(() => {
    for (const ws of terminals.splice(0)) ws.terminate();
  });

  const port = () => (server.address() as AddressInfo).port;

  async function openTerminal(): Promise<WebSocket> {
    const ws = new WebSocket(`ws://127.0.0.1:${port()}/`, terminalProtocols());
    terminals.push(ws);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    return ws;
  }

  function answerTo(ws: WebSocket, text: string): Promise<string> {
    return new Promise((resolve, reject) => {
      ws.once('message', (data) => resolve(data.toString()));
      ws.once('close', () => reject(new Error('the terminal is closed')));
      ws.send(text);
    });
  }

  /** Sends one frame with an unknown opcode right behind the handshake. Ends when the server is done with it. */
  function sendInvalidFrame(protocols: string[]): Promise<void> {
    const handshake = [
      'GET / HTTP/1.1',
      'Host: 127.0.0.1',
      'Connection: Upgrade',
      'Upgrade: websocket',
      'Sec-WebSocket-Version: 13',
      'Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==',
      ...(protocols.length ? [`Sec-WebSocket-Protocol: ${protocols.join(', ')}`] : []),
    ];
    return new Promise((resolve, reject) => {
      const socket = connect(port(), '127.0.0.1');
      let received = Buffer.alloc(0);
      socket.on('data', (data) => {
        received = Buffer.concat([received, data]);
        const end = received.indexOf('\r\n\r\n');
        // 0x88 is the close frame of the server.
        if (end >= 0 && received[end + 4] === 0x88) socket.end();
      });
      socket.on('close', () => resolve());
      socket.on('error', reject);
      socket.write(
        Buffer.concat([
          Buffer.from(`${handshake.join('\r\n')}\r\n\r\n`),
          Buffer.from([0x83, 0x80, 0, 0, 0, 0]),
        ]),
      );
    });
  }

  it.each([
    ['refused', () => []],
    ['accepted', terminalProtocols],
  ])('ends that connection only: %s', async (_name, protocols) => {
    const other = await openTerminal();

    await sendInvalidFrame(protocols());

    expect(uncaught).toEqual([]);
    expect(logged).toContainEqual([{ code: 'WS_ERR_INVALID_OPCODE' }, expect.any(String)]);
    expect(await answerTo(other, 'still here')).toBe('still here');
    const later = await openTerminal();
    expect(await answerTo(later, 'a new one')).toBe('a new one');
  });
});
