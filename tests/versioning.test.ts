import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

const read = (path: string): string => readFileSync(join(REPO_ROOT, path), 'utf8');

describe('VERSIONING.md', () => {
  it('names the TypeScript floor that verify-consumer tests', () => {
    const pin = JSON.parse(read('package.json')).devDependencies['typescript-floor'];
    const [, major, minor] = /^npm:typescript@(\d+)\.(\d+)\.\d+$/.exec(pin) ?? [];
    expect(major, `typescript-floor is ${pin}`).toBeDefined();
    expect(read('VERSIONING.md')).toMatch(new RegExp(`TypeScript ${major}\\.${minor}\\b`));
  });

  it('names both module resolutions that verify-consumer tests', () => {
    expect(read('VERSIONING.md')).toContain('`nodenext`');
    expect(read('VERSIONING.md')).toContain('`bundler`');
  });
});
