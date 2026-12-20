# Contributing to rudra-js

Thanks for looking. This is a small project maintained in spare time. It will help the most if you
open an issue to check that the idea fits, ahead of writing any code. You can see what we're aiming
at in _Scope_ below.

## Getting set up

You'll need Node `>=22.12`, as Node 20 is end of life. Also, `scripts/verify-consumer.mjs` needs
`--experimental-strip-types`, but 20.19 doesn't have that. `.nvmrc` names an exact version. If you
want to change this, have a look at [The npm pin](#the-npm-pin) first, because the publishing
workflows also read this file.

```sh
nvm use
npm ci
npm run build      # the packages resolve each other through dist/
npm test
```

Keep `npm run test:watch` running while you work, with `npx tsc -b --watch` beside it: tests have to
use `dist/` to reach the other packages, but watch mode won't rebuild that.

## Scope

rudra-js turns **one validated tracking payload into one renderable component specification**. That
boundary is the design:

- It doesn't collect, store or aggregate tracking data. The host owns its pipeline and hands over a
  JSON object per render.
- It doesn't ship a model. Adapters implement `ComponentProvider`.
- It doesn't own the rendering. A registry of components does.

If a proposal stays inside this boundary, it will be easy to accept. If it moves the boundary, we
need to talk first. Often the answer will be "your host can do this already", and it's better to
hear that early than after you've written the code.

## Sending a change

- Your pull request has to be a single coherent change. If you have a rename and a bug fix in a
  branch, that's two pull requests.
- All of the checks below have to pass. CI will run these too.
- Use the description to tell us how you convinced yourself that the tests would catch a regression.
  This is worth more to us than a coverage number.
- For anything a host would notice, add a line under `[Unreleased]` in
  [CHANGELOG.md](./CHANGELOG.md). If none is needed, you have to say why in the description.

Contributions are licensed under the MIT licence in [LICENSE](./LICENSE), the same licence the rest
of the project uses. By sending a pull request you're confirming you have the right to submit the
work: you wrote it, or whoever holds the rights to it has let you contribute it here. There's no
separate agreement to sign.

## Deprecating something

Once its replacement has shipped, we deprecate something in a minor. Tag it `/** @deprecated use X */` and add a "Deprecated" entry to the CHANGELOG. It will only be
removed in the next major.

Other than this tag, the source has no TSDoc. We make an exception for it because editors show the name with a strikethrough and TypeScript reports it. For what counts as breaking, see
[VERSIONING.md](./VERSIONING.md).

## Naming

In a published package, names are permanent in a way internal names aren't. A consumer will just see
the name, with none of the file around it. Renaming it later will also be a breaking change. Most of the rules below will have to be caught in review, because a linter can't.

### The rules

**1. Never shadow a TypeScript built-in or a platform global.**

`Pick`, `Omit`, `Record`, `Partial`, `Exclude`, `Parameters`, `ReturnType` and all the other utility types are in scope in any consumer's file. Naming an export `Pick` is more than bad style, since importing it will remove `Pick<T, K>` from that module. Some platform globals have this
problem too: `Event`, `Request`, `Response`, `Node`, `Element`, `Text`, `Range`, `Selection`, `File`
and `Location`.

To fix these, you can add a domain prefix: `ProductPick`, not `Pick`.

**2. Spell it out. No abbreviations, no invented shorthand.**

`ProductReference`, not `ProductRef`. `configuration`, not `config`. `index`, not `idx`. `error`,
not `err`.

An acronym can be used if it's the standard term in the domain and is _never_ written out in full by
the people who use it (`sku`, `url`, `html`, `json`). `SKU` is fine, but `Ref` isn't. In a package
that also ships React components, that name will actively mislead.

**3. Booleans read as a question, and answer it positively.**

Prefix with `is`, `has` or `are`. Never name the negative:

```ts
isInStock; // not inStock, not outOfStock
isUsable; // not usable
hasSupportedBasis; // not basisHolds
```

`isNotEnabled` is not allowed at all. To read `!isNotEnabled` you have to negate twice in your head.

**4. Filenames are kebab-case noun phrases naming the concept the module owns.**

Verbs belong in function names, not filenames: `product-selection.ts` exporting `selectProducts`,
not `select.ts`.

Also avoid any name that a tool might claim. Most JavaScript developers will take `spec.ts` for a
test file, since `.spec.ts` is a test convention. That's why we went with `component-spec.ts`.

Enforced by `unicorn/filename-case`.

**5. An exported name has to make sense with no other context.**

All the reader will see is `import { Block } from '@rudra-js/core'`. A name that needs its
neighbours in the file to make sense is too short.

**6. Match the name to the shape.** A function that returns a boolean has to be named as a predicate
(`showsAnyProduct`). A function that builds something has to be named as a builder (`buildDigest`).
A type and its schema share a stem, like `ProductReference` and `productReferenceSchema`.

### Case conventions

| Construct                                       | Convention             |
| ----------------------------------------------- | ---------------------- |
| Variables, functions, parameters, object fields | `camelCase`            |
| Types, interfaces, classes                      | `PascalCase`           |
| Module-level constants that are configuration   | `SCREAMING_SNAKE_CASE` |
| Files and directories                           | `kebab-case`           |

### When to rename

Up to the first published release you can rename freely. It costs nothing. After that you'll need
real breakage or a real collision to justify a rename, because it will be a major-version change.

## Core's browser entry

`@rudra-js/core/schemas` is the entry for browser code. It's loaded at runtime by react and a2ui.
This means `packages/core/src/schemas.ts` may only re-export from files that import nothing from
Node, directly or indirectly. At the moment those are `tracking-input.ts`, `component-spec.ts` and
`product-display.ts`. `spec-cache.ts` has to stay out because it imports `node:crypto`.
`component-generator.ts` has to stay out as well, since it imports that file.
`tests/react/browser-entry.test.ts` will fail if `node:crypto` comes in. It loads `@rudra-js/react`,
which loads this entry.

`packages/core/schemas/package.json` points tools that ignore `exports` to the same built files.
`packages/core/src/schemas.test.ts` checks that the two agree.

## Tests

Any behaviour that a comment claims is true needs a test that will fail when it stops being true.
Two habits are worth more here than a coverage percentage.

**Assert the value, not a relation between two derived values.** Two results can agree and both be
wrong. If some bug empties both sides, an equality check will pass but pin nothing.

**Mutate the source and confirm the suite notices.** It's not a test if it passes when you break the
thing it names. If a mutation fails nothing, either the test proves nothing or the mutation is
equivalent. You'll have to find out which it is before moving on.

## Checks

`npm run check` runs all six in order and stops at the first failure:

```sh
npm run build
npm run typecheck        # includes test files, which the build does not
npm run lint
npm run format:check
npm test
npm run verify:consumer  # packs every package and uses them from outside the repo
```

In CI they all run as a single `npm run check` step. The step's log will show which of them failed.

## Releasing

Make the version bump a pull request of its own and merge it. A bump is more than the `version`
fields: the new version also has to get to all the places that name it. Most misses will be caught
by `tests/release-manifests.test.ts`, on the pull request and again in `release.yml` before anything
is published. These are the places:

- `version` in the root manifest, in all of the `packages/*/package.json` files and in
  `examples/demo/package.json`.
- All the peer ranges the packages declare on their siblings. For a minor, `^1.0.0` becomes `^1.1.0`
  in `packages/core`, `packages/react`, `packages/anthropic`, `packages/openai` and `packages/a2ui`
  (two there, core and react). In a patch they will be left alone, unless the patch needs a fix from a sibling. If it
  does, it raises just that peer to the sibling's new patch, like `^1.2.1`. Because the test can't
  tell when a patch needs this, you'll have to check it by hand. Should a peer be left behind at a
  minor, a stale `^1.0.0` will install next to 1.1.0 without complaint. This can leave a new package
  next to an older sibling that lacks what it calls. The manifest test will catch that.
- All the exact sibling pins those five have in `devDependencies` (two in `packages/a2ui`) and the
  three in `examples/demo`.
- `package-lock.json`, regenerated with the npm the release installs:

  ```sh
  npm install -g npm@11.19.1
  npm install --package-lock-only --ignore-scripts
  ```

  Node 22.21.1 ships npm 10.9.4. That version of npm drops the lockfile's `libc` fields and doesn't
  tell you. The runner uses those fields to pick the glibc or musl build of native packages like
  Next's SWC, sharp and oxlint.

`tests/release-manifests.test.ts` covers most of this list: the versions, the major and minor of the
peers, the pins, the lockfile's rudra entries and the `Status:` line in `README.md`. Because it's
part of `npm run check`, a miss will fail the pull request. It can't see whether a patch needed to
raise a peer. It also can't see which npm wrote the lockfile. A lockfile regenerated with npm 10
will have no `libc` fields and pass anyway. To check for that, run
`git diff origin/main -- package-lock.json | grep '^-.*libc'`. It should print nothing.

None of the paperwork is automated. `release.yml` will publish to npm and do nothing more: no GitHub
release, no CHANGELOG edit. In that pull request you'll also have to move the `## [Unreleased]`
heading and the `[unreleased]:` compare link at the bottom of `CHANGELOG.md`, since nothing fails if
you forget. The `Status:` line at the top of `README.md` is different. A test reads it and fails
until the line names the new version.

Then push a signed tag `vX.Y.Z` at the merge commit, while it's still the tip of `main`:

```sh
git tag -s v1.0.1 -m 'v1.0.1'
git push origin v1.0.1
```

Pushing a `v*` tag starts [`.github/workflows/release.yml`](.github/workflows/release.yml). It runs
the six checks a pull request runs (build included). After that it publishes `@rudra-js/attested`,
`@rudra-js/core`, `@rudra-js/react`, `@rudra-js/a2ui` and `@rudra-js/anthropic` in that order, using
`npm publish --provenance`.

`@rudra-js/openai` isn't in that list yet. It needs a placeholder published by hand and a trusted
publisher first (see [What publishing is bound to](#what-publishing-is-bound-to)), then a step right after core, its
only peer. Until then a tag skips it, but bump its version with the others. In the pull request that
adds the step, drop the "Not on npm yet" notes from the root README's package table and the top of
`packages/openai/README.md`.

That's the order an install can satisfy. `@rudra-js/attested` has to go first, because it depends on
nothing and core declares it as a peer. Core has to be published ahead of react and anthropic,
because they declare it as a peer. a2ui has to be published after react, because it declares core
and react. With npm, you can't publish over a half-finished release. A package that went out ahead
of a failure will be public and stuck at a version the next tag can't reuse.

Three steps will run before anything is installed. Any one of them stops the release: the tagged
commit has to be on `main`, it has to be the tip of `main` and the tag has to equal the `version` in
`packages/core/package.json`. All the package manifests have this version too.

Of the three, the tip check is the strict one (it's strict on purpose). It takes more than being on
`main`, because all the commits after the bump also read the bumped version. With a tag a few
commits back, the other two checks would pass and the release would publish a tree that's missing
whatever landed since. You wouldn't be able to undo this. The provenance would also point at a real
`main` commit. This strict check has a price: a tag will be used up if `main` moves between your tag
push and the start of the job.

Be careful with tags. Once you've pushed a tag that matches `v*`, you can't move or delete it. This
means a tag that fails a check is used up. To fix this, you'll have to bump the version and tag
again. This is also true of a version that did publish: npm rejects a republish. To fix a mistake
you'll have to tag a new patch version, not retry the old one.

### The npm pin

Both `release.yml` and `rehearsal.yml` install `npm@11.19.1` before they publish. Node 22 ships npm
10, but that can't do trusted publishing at all. For this you need npm 11.5.1 or newer, which reads
the OIDC token itself.

For trusted publishing you'll also need Node 22.14 or newer. That's higher than the `>=22.12` floor
the packages declare and also higher than the `>=22.9` that npm asks for. Both of the workflows take
their Node version from `.nvmrc`. This is why `.nvmrc` names an exact version and not the `22` line:
with `22` the runner can pick any 22.x it has cached (which could be older than 22.14). Nothing will
check that `.nvmrc` stays at 22.14 or above. If it drops, the first sign of trouble will be a
release that cannot publish, on a tag you cannot reuse.

We pin npm to an exact version and not a range, since npm is what does the publishing. If the
publisher changes under you between two releases, you don't want to find out in the middle of a
release.

This pin isn't watched against new npm releases. You'll have to bump it by hand, in both files.
You'll also have to look before you merge, because nothing checks that the two match:

```sh
grep -n 'npm@' .github/workflows/release.yml .github/workflows/rehearsal.yml
```

Usually `.nvmrc` will need a bump as well. npm 12 declares `^22.22.2 || ^24.15.0 || >=26.0.0`.
`.nvmrc` is 22.21.1 and `.npmrc` sets `engine-strict=true`, so on today's Node an install of npm 12
will be refused outright.

After bumping the pin, run `rehearsal.yml`. It installs that npm and does a `--dry-run` publish of
all the packages. A broken npm will show up there instead of halfway through a release. It doesn't
go near OIDC, though: no `npm` environment, no `id-token: write`, no `--provenance`. A green
rehearsal will tell you that packing and the checks are fine, but not that the publish will
authenticate.

### What publishing is bound to

This repository has no npm token anywhere. Each of the published packages has a trusted publisher
set up on npmjs.com. All of these publishers name the same three things: this repository, the
workflow file `release.yml` and the GitHub environment `npm`. With `id-token: write`, the workflow
mints an OIDC token for npm to check against those three.

Publishing will stop if you rename the workflow file, rename the environment or move the repository.
It won't start again until the publisher on npmjs.com is edited to match. npm will give you an error
saying the token doesn't match a configured publisher. It won't say which of the three is wrong.

Adding a package takes three edits. You'll need a trusted publisher for its name on npmjs.com and a
`npm publish --provenance --access public` step in `release.yml` with its `working-directory`.
`rehearsal.yml` will also need the matching `npm publish --dry-run --access public` step, at the
same place in its list. There can't be a publisher until the package exists. You'll have to publish
a placeholder version by hand first, then configure it. When you do, allow direct `npm publish`:
configurations made after 3 September 2026 allow only `npm stage publish` unless you change that.
Create it no more than two days before the tag that first publishes the package, because a
configuration that hasn't been used for a publish by then expires. Put the new `release.yml` step as early as
its peers allow (ahead of everything, if nothing it declares as a peer has to land first). That way
an auth failure will cost as little as possible.

If a publish does half-finish (attested published, core failed), there's nothing to publish the rest
by hand with. Bump the patch version on all of them, merge and tag again. Don't go looking for a
token to finish the run. If the npmjs.com settings of a package don't require trusted publishing, it
will accept a granular token. You'd be left with a version where some of the tarballs are attested
and some aren't.

## Reporting a security issue

Please don't open a public issue. Read [SECURITY.md](./SECURITY.md) instead. We can use GitHub's
private vulnerability reporting to get a private thread, plus a private fork to prepare a fix in.

## Behaviour

This project follows the [Contributor Covenant](./CODE_OF_CONDUCT.md). It applies to issues, pull
requests, discussions and anywhere else the project is represented.
