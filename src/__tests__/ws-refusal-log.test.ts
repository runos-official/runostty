import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { WebSocket } from 'ws';

const { logged, servers } = vi.hoisted(() => ({
  logged: [] as unknown[][],
  servers: [] as unknown[],
}));

vi.mock('../lib/logger', () => {
  const write = (...args: unknown[]) => void logged.push(args);
  return { logger: { info: write, warn: write, error: write } };
});
// A refused connection never starts a shell, so the native module is not needed.
vi.mock('node-pty', () => ({ spawn: vi.fn() }));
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

describe('the log of a refused WebSocket', () => {
  let server: Server;
  const signals = ['SIGTERM', 'SIGINT'] as const;
  const listenersBefore = signals.map((signal) => process.listeners(signal));

  beforeAll(async () => {
    vi.stubEnv('PORT', '0');
    await import('../server');
    server = servers[0] as Server;
    if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    signals.forEach((signal, i) => {
      for (const listener of process.listeners(signal)) {
        if (!listenersBefore[i].includes(listener)) process.off(signal, listener);
      }
    });
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    logged.length = 0;
  });

  function closeCodeOf(address: string): Promise<number> {
    const { port } = server.address() as AddressInfo;
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}${address}`);
      ws.on('close', resolve);
      ws.on('error', reject);
    });
  }

  it.each(['/?token=example-value', '/shell?dir=/home/dev&pass=example-value'])(
    'names the path and the reason, and never the query: %s',
    async (address) => {
      expect(await closeCodeOf(address)).toBe(4401);

      const text = JSON.stringify(logged);
      expect(text).not.toContain('example-value');
      expect(text).not.toContain('?');
      expect(logged).toContainEqual([
        expect.objectContaining({ path: address.split('?')[0], reason: expect.any(String) }),
        expect.any(String),
      ]);
    },
  );
});
