import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

const read = (path: string): string => readFileSync(join(REPO_ROOT, path), 'utf8');

type Deps = Record<string, string>;

interface Manifest {
  version: string;
  dependencies?: Deps;
  devDependencies?: Deps;
  peerDependencies?: Deps;
}

const readManifest = (path: string): Manifest => JSON.parse(read(path));

const version = readManifest('package.json').version;
const [major, minor, patch] = version.split('.');

const packagePaths = readdirSync(join(REPO_ROOT, 'packages')).map((name) => `packages/${name}`);
const workspacePaths = [...packagePaths, 'examples/demo'];

const siblings = (deps: Deps = {}): [string, string][] =>
  Object.entries(deps).filter(([name]) => name.startsWith('@rudra-js/'));

describe('release manifests', () => {
  it('every workspace manifest has the root version', () => {
    for (const path of workspacePaths) {
      expect(readManifest(`${path}/package.json`).version, `${path}/package.json version`).toBe(
        version,
      );
    }
  });

  it("sibling peers start at the release's own minor", () => {
    for (const path of packagePaths) {
      const { peerDependencies } = readManifest(`${path}/package.json`);
      for (const [name, range] of siblings(peerDependencies)) {
        const peerPatch = range.match(new RegExp(`^\\^${major}\\.${minor}\\.(\\d+)$`))?.[1];
        expect(
          peerPatch !== undefined && Number(peerPatch) <= Number(patch),
          `${path}/package.json peerDependencies.${name} is ${range}`,
        ).toBe(true);
      }
    }
  });

  it('sibling pins name the exact version', () => {
    for (const path of packagePaths) {
      const { devDependencies } = readManifest(`${path}/package.json`);
      for (const [name, range] of siblings(devDependencies)) {
        expect(range, `${path}/package.json devDependencies.${name}`).toBe(version);
      }
    }
    const { dependencies } = readManifest('examples/demo/package.json');
    for (const [name, range] of siblings(dependencies)) {
      expect(range, `examples/demo/package.json dependencies.${name}`).toBe(version);
    }
  });

  it('the lockfile agrees with the manifests', () => {
    const lock = JSON.parse(read('package-lock.json')) as {
      version: string;
      packages: Record<string, Manifest>;
    };
    expect(lock.version, 'package-lock.json version').toBe(version);
    expect(lock.packages['']?.version, 'package-lock.json packages[""].version').toBe(version);
    for (const path of workspacePaths) {
      const manifest = readManifest(`${path}/package.json`);
      const entry = lock.packages[path];
      expect(entry?.version, `package-lock.json packages["${path}"].version`).toBe(
        manifest.version,
      );
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies'] as const) {
        for (const [name, range] of siblings(manifest[field])) {
          expect(
            entry?.[field]?.[name],
            `package-lock.json packages["${path}"].${field}.${name}`,
          ).toBe(range);
        }
      }
    }
  });

  it('the README Status line names the version', () => {
    expect(read('README.md')).toContain(`**Status: \`${version}\``);
  });
});
