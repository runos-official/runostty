import { describe, expect, it } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
import path from 'node:path';

const root = path.resolve(__dirname, '../../..');

/** scripts/entrypoint_test.sh makes users and writes to /home, so it gets a container of its own. */
describe('entrypoint.sh', () => {
  it('prepares both homes and starts the server', async () => {
    const image = await GenericContainer.fromDockerfile(root, 'Dockerfile.test').build();
    let output = '';
    const container = await image
      .withEnvironment({ RUNOSTTY_DISPOSABLE: '1' })
      .withCopyDirectoriesToContainer([
        { source: path.join(root, 'scripts'), target: '/src/scripts' },
        { source: path.join(root, 'image'), target: '/src/image' },
      ])
      .withCopyFilesToContainer([
        { source: path.join(root, 'entrypoint.sh'), target: '/src/entrypoint.sh' },
      ])
      .withCommand([
        'bash',
        '-c',
        'bash /src/scripts/entrypoint_test.sh; echo "entrypoint test ended with $?"; sleep 60',
      ])
      .withLogConsumer((stream) => stream.on('data', (line) => (output += line)))
      .withWaitStrategy(Wait.forLogMessage(/entrypoint test ended with/))
      .start();
    await container.stop();
    expect(output).toContain('entrypoint test ended with 0');
  }, 300_000);
});
