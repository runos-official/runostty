import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// `npm install` without the lock file takes the newest packages of the day, so two images of one
// commit could hold different ones, and the tests would run with others than the image.
describe.each(['Dockerfile', 'Dockerfile.test'])('%s', (name) => {
  const text = readFileSync(path.resolve(__dirname, '../..', name), 'utf8');

  it('installs the packages of the server from the lock file', () => {
    expect(text).toMatch(/^COPY .*\bpackage-lock\.json\b.* \.\/$/m);
    expect(text).toMatch(/^RUN npm ci && npm run build\b/m);
    expect(text).not.toMatch(/\bnpm (install|i)(?! -g)\b/);
  });
});
