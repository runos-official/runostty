import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(__dirname, '../..');
const script = path.join(root, 'image/lib/cli-passphrase.sh');
const profile = path.join(root, 'image/profile.d/runos-cli.sh');

let home: string;
let folder: string;
let file: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'runostty-home-'));
  folder = path.join(home, '.config/runos');
  file = path.join(folder, 'credential-passphrase');
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const env = (extra = {}) => ({ PATH: process.env.PATH ?? '', HOME: home, ...extra });
const make = () => spawnSync('sh', [script], { env: env(), encoding: 'utf8' });
const mode = (p: string) => (fs.statSync(p).mode & 0o777).toString(8);

describe('the passphrase file for the RunOS CLI', () => {
  it('holds 32 random bytes that only the user can read, and prints nothing', () => {
    const run = make();
    expect(run).toMatchObject({ status: 0, stdout: '', stderr: '' });
    expect(fs.readFileSync(file, 'utf8')).toMatch(/^[0-9a-f]{64}$/);
    expect([mode(folder), mode(file)]).toEqual(['700', '600']);
    expect(fs.readdirSync(folder)).toEqual(['credential-passphrase']);
  });

  it('closes a folder that others can open', () => {
    fs.mkdirSync(folder, { recursive: true, mode: 0o755 });
    make();
    expect(mode(folder)).toBe('700');
  });

  it('is never replaced when it has content', () => {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(file, 'a phrase from before');
    expect(make().status).toBe(0);
    expect(fs.readFileSync(file, 'utf8')).toBe('a phrase from before');
  });

  it('is made again when it is empty, because the CLI refuses an empty passphrase', () => {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(file, '');
    make();
    expect(fs.readFileSync(file, 'utf8')).toHaveLength(64);
  });

  it('fails when there is no place for it', () => {
    fs.writeFileSync(path.join(home, '.config'), 'not a folder');
    expect(make().status).toBe(1);
  });
});

describe('the profile script', () => {
  const seen = (extra = {}) =>
    execFileSync(
      'sh',
      ['-eu', '-c', `. "${profile}"; printf %s "\${RUNOS_CREDENTIAL_PASSPHRASE-unset}"`],
      { env: env(extra), encoding: 'utf8' },
    );

  it('gives the passphrase of the user to the shell', () => {
    make();
    expect(seen()).toBe(fs.readFileSync(file, 'utf8'));
  });

  it('leaves a passphrase alone that is set already', () => {
    make();
    expect(seen({ RUNOS_CREDENTIAL_PASSPHRASE: 'my own' })).toBe('my own');
  });

  it('sets nothing when there is no file', () => {
    expect(seen()).toBe('unset');
  });
});

describe('the image', () => {
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');

  // The image is the same for everybody, so a passphrase in it would be too.
  it('holds the script and no passphrase', () => {
    expect(dockerfile).toMatch(/^COPY --chmod=755 image\/lib\/ \/usr\/local\/lib\/runostty\/$/m);
    expect(dockerfile).toMatch(/^COPY --chmod=644 image\/profile\.d\/ \/etc\/profile\.d\/$/m);
    expect(dockerfile).not.toMatch(/^RUN .*cli-passphrase/m);
    const check = `RUN test -z "$(find /home /opt /root -name '*credential-passphrase*')"`;
    expect(dockerfile.split(check)[0]).toContain(
      'RUN cp -a /home/devops /opt/runostty-skel-devops',
    );
    expect(dockerfile).toContain(check);
  });
});
