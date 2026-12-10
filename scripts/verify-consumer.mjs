import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PACKAGES = readdirSync(join(REPO_ROOT, 'packages'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted();

const DECLARATION = /\.d\.[cm]?ts$/;
const EMITTED = /^dist\/.+\.[cm]?js$/;

const RENDERER = ['react-dom'];

const MUST_NOT_RESOLVE = 'prettier';
const FORBIDDEN_PLACEHOLDER = '__FORBIDDEN_PACKAGE__';
const SUCCESS = '  render + isolation: ok';

const PLANTED = 'RudraNotDeclaredAnywhere';

const PASSES = [
  {
    name: 'nodenext',
    binary: join(REPO_ROOT, 'node_modules/typescript/bin/tsc'),
    floor: false,
    module: 'nodenext',
    moduleResolution: 'nodenext',
  },
  {
    name: 'floor-nodenext',
    binary: join(REPO_ROOT, 'node_modules/typescript-floor/bin/tsc'),
    floor: true,
    module: 'nodenext',
    moduleResolution: 'nodenext',
  },
  {
    name: 'bundler',
    binary: join(REPO_ROOT, 'node_modules/typescript/bin/tsc'),
    floor: false,
    module: 'esnext',
    moduleResolution: 'bundler',
  },
];

const packageDirectoryOf = (binary) => dirname(dirname(realpathSync(binary)));

const versionOf = ({ binary }) =>
  JSON.parse(readFileSync(join(packageDirectoryOf(binary), 'package.json'), 'utf8')).version;

function checkToolchain() {
  const { devDependencies } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  const floor = devDependencies['typescript-floor'].replace('npm:typescript@', '');
  const major = /\d+/.exec(devDependencies.typescript)[0];

  for (const pass of PASSES) {
    if (!existsSync(pass.binary)) {
      throw new Error(
        `the ${pass.name} pass has no ${relative(REPO_ROOT, pass.binary)}. Run npm ci.`,
      );
    }
    const found = versionOf(pass);
    const wanted = pass.floor ? floor : `${major}.x`;
    if (pass.floor ? found !== floor : found.split('.')[0] !== major) {
      throw new Error(
        `the ${pass.name} pass found TypeScript ${found}, wanted ${wanted}. Run npm ci.`,
      );
    }
  }

  const linked = packageDirectoryOf(join(REPO_ROOT, 'node_modules/.bin/tsc'));
  if (linked !== realpathSync(join(REPO_ROOT, 'node_modules/typescript'))) {
    throw new Error(
      `node_modules/.bin/tsc points into ${relative(REPO_ROOT, linked)}, wanted node_modules/typescript. Run npm ci.`,
    );
  }
}

const run = (command, args, cwd) => {
  try {
    return execFileSync(command, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  } catch (error) {
    process.stdout.write(error.stdout ?? '');
    throw error;
  }
};

const expectedOptions = (pass) => ({
  skipLibCheck: false,
  module: pass.module,
  moduleResolution: pass.moduleResolution,
  strict: true,
  types: [],
  lib: ['es2022', 'dom'],
  verbatimModuleSyntax: true,
  exactOptionalPropertyTypes: true,
});

const compilerOptions = (pass) => ({
  strict: true,
  noEmit: true,
  skipLibCheck: false,
  target: 'es2022',
  lib: ['es2022', 'dom'],
  module: pass.module,
  moduleResolution: pass.moduleResolution,
  verbatimModuleSyntax: true,
  exactOptionalPropertyTypes: true,
  types: [],
});

const manifestOf = (packageName) =>
  JSON.parse(readFileSync(join(REPO_ROOT, 'packages', packageName, 'package.json'), 'utf8'));

const dependencyNames = (manifest) =>
  Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies });

const DIRECTORY_OF = new Map(PACKAGES.map((name) => [manifestOf(name).name, name]));

const closureOf = (packageName, leftOut) => {
  const closure = new Set();
  const walk = (directory) => {
    for (const name of dependencyNames(manifestOf(directory))) {
      if (closure.has(name) || leftOut.has(name)) continue;
      closure.add(name);
      if (DIRECTORY_OF.has(name)) walk(DIRECTORY_OF.get(name));
    }
  };
  walk(packageName);
  return closure;
};

const link = (into, name, source) => {
  mkdirSync(dirname(join(into, name)), { recursive: true });
  symlinkSync(source, join(into, name), 'dir');
};

const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'rudra-consumer-')));
const consumer = join(workspace, 'app');
const modules = join(consumer, 'node_modules');
const solo = join(workspace, 'solo');

const extract = (tarball, into) => {
  mkdirSync(into, { recursive: true });
  run('tar', ['-xzf', join(workspace, tarball), '-C', into, '--strip-components=1']);
};

const typecheck = (binary, config) =>
  spawnSync(binary, ['-p', config], { cwd: dirname(config), encoding: 'utf8' });

const runConsumer = (file) =>
  spawnSync('node', ['--experimental-strip-types', file], { cwd: consumer, encoding: 'utf8' });

function packAndInstall() {
  mkdirSync(join(modules, '@rudra-js'), { recursive: true });

  const tarballs = new Map();
  const shipped = new Map();
  for (const packageName of PACKAGES) {
    const [{ filename, files }] = JSON.parse(
      run(
        'npm',
        ['pack', '--ignore-scripts', '--json', '--pack-destination', workspace],
        join(REPO_ROOT, 'packages', packageName),
      ),
    );

    tarballs.set(packageName, filename);

    const paths = files.map((file) => file.path);
    const declarations = paths.filter((path) => DECLARATION.test(path));

    const untyped = paths
      .filter((path) => EMITTED.test(path))
      .filter((path) => !declarations.includes(path.replace(/\.([cm]?)js$/, '.d.$1ts')));
    if (untyped.length > 0) {
      throw new Error(`@rudra-js/${packageName} ships no declaration for ${untyped.join(', ')}`);
    }
    if (packageName === 'core' && !paths.includes('schemas/package.json')) {
      throw new Error('@rudra-js/core ships no schemas/package.json for tools that ignore exports');
    }
    shipped.set(packageName, declarations);

    extract(filename, join(modules, '@rudra-js', packageName));
  }

  return { tarballs, shipped };
}

const nestedDependency = (packageName, name) => {
  const path = join(REPO_ROOT, 'packages', packageName, 'node_modules', name);
  return existsSync(path) ? path : null;
};

const installedDependency = (packageName, name) =>
  nestedDependency(packageName, name) ?? join(REPO_ROOT, 'node_modules', name);

function linkThirdParty() {
  const external = new Set([...RENDERER, '@types/react', '@types/react-dom']);
  for (const packageName of PACKAGES) {
    for (const name of dependencyNames(manifestOf(packageName))) {
      if (name.startsWith('@rudra-js/')) continue;
      external.add(name);
      const nested = nestedDependency(packageName, name);
      if (nested) link(join(modules, '@rudra-js', packageName, 'node_modules'), name, nested);
    }
  }
  for (const name of external) link(modules, name, join(REPO_ROOT, 'node_modules', name));
}

function writeConsumer(fixture, file, specifier) {
  const source = fixture.replaceAll(FORBIDDEN_PLACEHOLDER, specifier);
  if (!source.includes(`const forbidden: string = '${specifier}';`)) {
    throw new Error(`${file} does not declare: const forbidden: string = '${specifier}';`);
  }
  writeFileSync(join(consumer, file), source);
}

function writeConsumerFiles() {
  writeFileSync(
    join(consumer, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module', version: '1.0.0' }, null, 2),
  );

  const fixture = readFileSync(join(REPO_ROOT, 'scripts/consumer-fixture.ts'), 'utf8');
  if (!fixture.includes(FORBIDDEN_PLACEHOLDER)) {
    throw new Error(`consumer-fixture.ts no longer holds ${FORBIDDEN_PLACEHOLDER}`);
  }

  writeConsumer(fixture, 'consumer.ts', MUST_NOT_RESOLVE);
  writeConsumer(fixture, 'malformed.ts', `${MUST_NOT_RESOLVE}%zz`);
}

function consumerProgram() {
  return {
    label: 'the consumer',
    failure: 'the consumer did not typecheck against the packed packages',
    root: consumer,
    project: { include: ['consumer.ts'] },
    declarationFiles: PACKAGES.map((packageName) => {
      const unpacked = join(modules, '@rudra-js', packageName);
      return join(unpacked, JSON.parse(readFileSync(join(unpacked, 'package.json'), 'utf8')).types);
    }),
  };
}

function soloProgram(packageName, tarball, declarations, label, leftOut) {
  const root = join(solo, label.replaceAll(/\W+/g, '-'));
  const soloModules = join(root, 'node_modules');
  extract(tarball, join(soloModules, '@rudra-js', packageName));

  for (const dependency of closureOf(packageName, leftOut)) {
    link(
      soloModules,
      dependency,
      DIRECTORY_OF.has(dependency)
        ? join(modules, '@rudra-js', DIRECTORY_OF.get(dependency))
        : installedDependency(packageName, dependency),
    );

    const types = `@types/${dependency}`;
    if (existsSync(join(REPO_ROOT, 'node_modules', types))) {
      link(soloModules, types, join(REPO_ROOT, 'node_modules', types));
    }
  }

  const files = declarations.map((path) => join('node_modules', '@rudra-js', packageName, path));

  return {
    label,
    failure: `a declaration published by @rudra-js/${packageName} did not typecheck: ${label}`,
    root,
    project: { files },
    declarationFiles: files.map((path) => join(root, path)),
  };
}

function configure(program, pass) {
  const config = join(program.root, `tsconfig.${pass.name}.json`);
  writeFileSync(
    config,
    JSON.stringify({ compilerOptions: compilerOptions(pass), ...program.project }, null, 2),
  );
  return { ...program, config };
}

function checkOptions(config, pass) {
  const wanted = expectedOptions(pass);
  const resolved = JSON.parse(run(pass.binary, ['--showConfig', '-p', config])).compilerOptions;
  for (const [option, expected] of Object.entries(wanted)) {
    if (JSON.stringify(resolved?.[option]) !== JSON.stringify(expected)) {
      throw new Error(
        `tsc ${option} is ${JSON.stringify(resolved?.[option])}, must be ${JSON.stringify(expected)}`,
      );
    }
  }

  const softened = Object.keys(resolved).filter(
    (option) => resolved[option] === false && wanted[option] !== false,
  );
  if (softened.length > 0) {
    throw new Error(`tsc has ${softened.join(', ')} switched off`);
  }
}

function checkPlantedDefectIsReported(programs, binary) {
  const originals = new Map();
  for (const { declarationFiles } of programs) {
    for (const file of declarationFiles) originals.set(file, readFileSync(file, 'utf8'));
  }
  for (const [file, original] of originals) {
    writeFileSync(file, `${original}\nexport declare const planted: ${PLANTED};\n`);
  }
  const results = programs.map(({ config }) => typecheck(binary, config));
  for (const [file, original] of originals) {
    writeFileSync(file, original);
  }

  for (const [index, { label, config, declarationFiles }] of programs.entries()) {
    const lines = (results[index].stdout ?? '').split('\n');
    for (const file of declarationFiles) {
      const path = relative(dirname(config), file);
      if (!lines.some((line) => line.startsWith(`${path}(`) && line.includes(PLANTED))) {
        throw new Error(`control: ${label} never reported a defect planted in ${path}`);
      }
    }
  }
}

const A2UI_DECLARATION_ERRORS = [
  /node_modules\/@a2ui\/web_core\/src\/v0_8\/types\/types\.d\.ts\(\d+,\d+\): error TS2835:/,
  /node_modules\/@a2ui\/web_core\/src\/errors\.d\.ts\(\d+,\d+\): error TS2415: Class 'A2uiRpcError'/,
];

function typecheckOrThrow({ label, config, failure }, binary) {
  const result = typecheck(binary, config);
  if (result.status === 0) return;

  const errors = (result.stdout ?? '').split('\n').filter((line) => /error TS\d+:/.test(line));
  if (
    errors.length > 0 &&
    errors.every((line) => A2UI_DECLARATION_ERRORS.some((known) => known.test(line)))
  ) {
    console.log(`  ${label}: allowed ${errors.length} known errors in A2UI's own declarations`);
    return;
  }

  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  throw new Error(failure);
}

function mustFail(label, file) {
  const result = runConsumer(file);
  if (result.status === 0 || result.stdout.includes(SUCCESS)) {
    throw new Error(`control '${label}': the consumer reported isolation anyway`);
  }
}

function checkIsolation() {
  const rendered = runConsumer('consumer.ts');
  process.stdout.write(rendered.stdout);
  if (rendered.status !== 0 || !rendered.stdout.includes(SUCCESS)) {
    process.stderr.write(rendered.stderr);
    throw new Error('the consumer did not render and report isolation');
  }

  mustFail('an import failure that is not a resolution miss', 'malformed.ts');

  const planted = join(modules, MUST_NOT_RESOLVE);
  symlinkSync(join(REPO_ROOT, 'node_modules', MUST_NOT_RESOLVE), planted, 'dir');
  mustFail(`${MUST_NOT_RESOLVE} resolves`, 'consumer.ts');
  rmSync(planted);

  mkdirSync(planted);
  writeFileSync(
    join(planted, 'package.json'),
    JSON.stringify({ name: MUST_NOT_RESOLVE, version: '1.0.0', type: 'module', main: 'index.js' }),
  );
  writeFileSync(join(planted, 'index.js'), "import 'rudra-js-not-installed';\n");
  mustFail(`${MUST_NOT_RESOLVE} resolves but cannot load`, 'consumer.ts');
}

try {
  checkToolchain();
  const { tarballs, shipped } = packAndInstall();
  linkThirdParty();
  writeConsumerFiles();

  const programs = [
    consumerProgram(),
    ...PACKAGES.map((packageName) =>
      soloProgram(
        packageName,
        tarballs.get(packageName),
        shipped.get(packageName),
        `@rudra-js/${packageName} on its own`,
        new Set(),
      ),
    ),
    soloProgram(
      'a2ui',
      tarballs.get('a2ui'),
      ['dist/server.d.ts'],
      '@rudra-js/a2ui/server without its optional peers',
      new Set(Object.keys(manifestOf('a2ui').peerDependenciesMeta)),
    ),
  ];
  console.log(`  consumer: ${consumer}`);

  const declarations = [...shipped.values()].flat().length;
  for (const pass of PASSES) {
    const configured = programs.map((program) => configure(program, pass));
    for (const { config } of configured) checkOptions(config, pass);

    checkPlantedDefectIsReported(configured, pass.binary);
    for (const program of configured) typecheckOrThrow(program, pass.binary);

    console.log(
      `  typecheck (TypeScript ${versionOf(pass)}, ${pass.moduleResolution}, skipLibCheck off, ${declarations} declarations, each package alone): ok`,
    );
  }

  checkIsolation();
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
