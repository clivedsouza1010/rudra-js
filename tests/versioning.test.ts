import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

const LINK = 'https://github.com/clivedsouza1010/rudra-js/blob/main/VERSIONING.md';

const read = (path: string): string => readFileSync(join(REPO_ROOT, path), 'utf8');

const devDependency = (name: string): string =>
  JSON.parse(read('package.json')).devDependencies[name];

describe('VERSIONING.md', () => {
  it('states the TypeScript floor pinned as typescript-floor', () => {
    const pin = devDependency('typescript-floor');
    const [, floor] = /^npm:typescript@(\d+\.\d+)\.\d+$/.exec(pin) ?? [];
    expect(floor, `typescript-floor is ${pin}`).toBeDefined();
    const [, stated] =
      /\*\*TypeScript\.\*\* Tested on TypeScript (\d+\.\d+)\b/.exec(read('VERSIONING.md')) ?? [];
    expect(stated).toBe(floor);
  });

  it('names the TypeScript major pinned as typescript in the TypeScript bullet', () => {
    const [, major] = /(\d+)/.exec(devDependency('typescript')) ?? [];
    expect(major).toBeDefined();
    const bullet = /\*\*TypeScript\.\*\*.*(?:\n {2}\S.*)*/.exec(read('VERSIONING.md'))?.[0];
    expect(bullet).toMatch(new RegExp(`TypeScript ${major}(?!\\.?\\d)`));
  });

  it('names both module resolutions', () => {
    const doc = read('VERSIONING.md');
    expect(doc).toContain('`nodenext`');
    expect(doc).toContain('`bundler`');
  });

  it('is backed by the three verify-consumer passes it names', () => {
    const script = read('scripts/verify-consumer.mjs');
    expect(script).toContain('node_modules/typescript-floor/bin/tsc');
    expect(script).toContain("moduleResolution: 'nodenext'");
    expect(script).toContain("moduleResolution: 'bundler'");
  });

  it.each(readdirSync(join(REPO_ROOT, 'packages')))(
    'is linked from the %s README, which is all npm shows',
    (name) => {
      expect(read(`packages/${name}/README.md`)).toContain(LINK);
    },
  );

  it('is linked from CONTRIBUTING as a markdown link', () => {
    expect(read('CONTRIBUTING.md')).toContain('](./VERSIONING.md)');
  });
});
