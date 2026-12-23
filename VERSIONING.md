# Versioning

Here is what rudra-js promises from 1.0 on and what can still be changed. All six packages follow
semver, apart from the A2UI-facing parts of a2ui below.

## What semver covers

- Everything exported from the entry points each `package.json` lists in `exports`: core `.` and
  `./schemas`, react `.`, attested `.`, anthropic `.`, openai `.`, a2ui `.` and `./server`. Anything under
  `dist/` and `src/` isn't public and can be changed in any release.
- All six packages share a version and are released together. Raising the peer floor of a sibling
  isn't a breaking change.
- Documented defaults of core and react: generator options, input defaults, cache `ttlMs` and
  `maxEntries`, render props. Anthropic's `maxTokens` default is also covered. Anthropic's
  `thinking: { type: 'disabled' }` default will only be changed once none of the live models accept
  it. That change will get a CHANGELOG entry. OpenAI's `maxTokens` and
  `store: false` defaults are covered too, and so are its strict `json_schema` request and the rule
  that it sends no `reasoning_effort` unless you set one.
- Inputs. Minors will not start to refuse any payload, spec, prop or option that 1.x accepted at
  runtime, unless that exact input already made the same call throw. "At runtime" matters to
  plain-JS callers because they don't get the types. `FIELD_LIMITS` caps can be raised in a minor
  and only lowered in a major.
- Which fields reach the model in each mode, as listed in the core README. Sending a field the list
  leaves out is a major. Moving a per-shopper field into cohort prompts is also a major. Dropping a
  field is a minor.
- Interfaces you implement, `ComponentProvider` and `SpecCache`, will only gain optional members. A
  react `BlockRenderer` you write will keep working: its `{ block, context }` props can gain fields
  but won't lose any. Types rudra-js hands you can gain more fields in a minor. This covers core's
  `ComponentGenerator`, `GenerationEvent`, `ComponentSpec` and `ProviderRequest`, react's
  `BlockRenderContext` and attested's verify results. If your tests build one of these by hand, you
  may have to fill in a field a minor adds. Implementing `ComponentGenerator` by hand isn't
  supported. `BlockRegistry` follows the closed `BlockKind` union.

## Which unions can grow

- **Open.** Since any of these can gain more members in a minor, you should keep a default branch.
  These are the diagnostic unions: `DegradedReason`, `GenerationEvent['cache']`, the
  `data-rudra-degraded` values and attested's `Layer` and `LayerReport['strength']`.
- **Closed.** These make up the spec's vocabulary: `SpecSource`, `BlockKind`, `RecommendationBasis`,
  `TONES`, `BANNER_TONES`, `EMPHASIS`, plus the grid's `columns` (2, 3 or 4). Adding a member to any
  of them is a major and will bump `SPEC_VERSION`.
- `SPEC_VERSION` and the input's `schemaVersion` only move in a major. `GeneratedSpec` won't gain
  any fields in 1.x, because all of its fields have been made required-nullable for structured
  output. `ComponentSpec` can gain optional metadata fields in a minor. Older readers will strip
  these out.
- An older `parseComponentSpec` will reject a degraded reason that was added later. Upgrade spec
  readers together with spec writers. This is also true of products. An older `productSchema` will
  reject a product carrying a field that was added later, such as `itemGroupId`.

## What can change in a minor

- **Cache keys and prompt wording.** This also covers which requests share an entry. Changes like
  this will be noted in the CHANGELOG. Expect a miss per key. You will also have to re-run your
  warm-up job. A patch will only move keys for a security fix. A change that splits cohorts finer
  will make more calls and is a minor with a cost note. An entry that core can't parse is treated as
  a miss and overwritten. This way an old entry never breaks a page.
- **Copy rudra-js writes itself.** That's fallback headlines, rationale, the selector's reason lines
  and a2ui's `RUDRA_RECOMMENDATIONS_INSTRUCTIONS` and `.describe()` hints. This copy can change in a
  minor with a CHANGELOG line. In a patch it will only change to remove a claim core can't back.
  Export names, basis names and types stay covered.
- **Diagnostic text.** `GenerationEvent.violations`, attested's `Finding.reason` and the error messages of
  anthropic and openai are log text. Their wording can be changed in any release. Don't match on the
  wording. Match on `degradedReason`, on `layer` and `token`, on `instanceof Error` and on the
  `status` of an adapter's error instead.
- **The claim screen.** Built-in phrases, patterns and look-alike tables can grow in any release,
  because each addition is a safety fix. Letting through something the built-in screen used to catch
  is a minor with its own CHANGELOG entry. Anything that makes your `bannedPhrases` catch less or
  your `allowedPhrases` forgive more is a major. Look-alike additions will be counted as safety
  fixes even if your own lists end up matching differently. A stricter screen can turn a cached
  cohort spec into a fallback, because each cache hit re-runs the check.
- **Rendered markup.** Class names and `data-rudra-*` names are covered. Classes will stay inside
  their block's root class. Tags, heading levels, nesting and whitespace may change in a minor with
  a CHANGELOG note.
- **a2ui's A2UI-facing parts.** These follow A2UI instead of semver:
  - the `@a2ui/*` peer range
  - the A2UI protocol version plus the shape of the messages `buildRecommendationMessages` emits
    (`version`, the default `catalogId`, the `A2uiMessage[]` return type)
  - the A2UI and zod 3 types reachable from `rudraRecommendationsApi.schema` and from
    `createRudraRecommendationsComponent`'s return type

  They can be changed in a minor with a CHANGELOG entry plus a new install line. The rest of a2ui is
  under semver. All six packages will move to the next major together if A2UI forces a break that a
  minor can't absorb.

## Platforms

- **Node.** Any line past upstream end of life can be dropped in a minor. This will be announced one
  minor ahead. Node 22 will reach end of life on 2027-04-30.
- **React.** Adding a supported major is a minor, but dropping one is a major.
- **TypeScript.** Tested on TypeScript 5.5 (the floor) and TypeScript 7. The floor rises in a minor
  only past versions more than two years old.
- **Module resolution.** `nodenext` and `bundler` are supported. `node10` is best effort.
- **Browsers.** ES2022 is the target for core's `./schemas`, react and a2ui. It will take a major to
  raise that target.
- **zod.** Apart from a2ui's A2UI-facing zod 3 types above, 1.x is built on zod 4. Moving to a new
  zod major will be a rudra-js major. Small shifts in inferred types and JSON Schema output between
  zod 4 minors aren't a rudra-js break.

## Deprecation

Things are deprecated in a minor once their replacement has shipped, using an `@deprecated` tag plus
a CHANGELOG "Deprecated" entry. They will only be removed in the next major.

## Support

The latest 1.x minor gets fixes. The last 1.x minor will get security fixes for 6 months after 2.0
ships.
