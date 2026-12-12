# Versioning

What rudra-js promises from 1.0 on, and what can still move. All five packages follow semver, apart
from a2ui's A2UI-facing parts below.

## What semver covers

- Everything exported from the entry points each `package.json` lists in `exports`: core `.` and
  `./schemas`, react `.`, attested `.`, anthropic `.`, a2ui `.` and `./server`. Paths under `dist/`
  and `src/` aren't public and can change in any release.
- All five packages share one version and release together.
  Raising a sibling peer floor isn't a breaking change.
- Documented defaults of core and react: generator options, input defaults, cache `ttlMs` and
  `maxEntries`, render props. Anthropic's `maxTokens` default too. Anthropic's
  `thinking: { type: 'disabled' }` default changes only once no live model accepts it, with a
  CHANGELOG entry.
- Inputs. A minor won't start refusing a payload, spec, prop or option that 1.x accepted at runtime,
  unless that exact input already made the same call throw. "At runtime" matters for plain-JS
  callers, who don't get the types. `FIELD_LIMITS` caps can rise in a minor and fall only in a
  major.
- The list of fields that reach the model in each mode, as the core README gives it. Sending a field
  that list leaves out, or moving a per-shopper field into cohort prompts, is a major. Dropping a
  field is a minor.
- Interfaces you implement, `ComponentProvider` and `SpecCache`, only gain optional members. A react
  `BlockRenderer` you write keeps working: its `{ block, context }` props can gain fields, never
  lose them. Types rudra-js hands you can gain fields in a minor: core's `ComponentGenerator`,
  `GenerationEvent`, `ComponentSpec` and `ProviderRequest`, react's `BlockRenderContext`, and
  attested's verify results. If a test builds one by hand, a minor can add a field it has to fill
  in. Implementing `ComponentGenerator` by hand isn't supported. `BlockRegistry` follows
  `BlockKind`, which is closed.

## Which unions can grow

- **Open.** These can gain members in a minor, so keep a default branch. They are the diagnostic
  ones: `DegradedReason`, `GenerationEvent['cache']`, the `data-rudra-degraded` values, and
  attested's `Layer` and `LayerReport['strength']`.
- **Closed.** These are the spec's vocabulary. A new member is a major and bumps `SPEC_VERSION`:
  `SpecSource`, `BlockKind`, `RecommendationBasis`, `TONES`, `BANNER_TONES`, `EMPHASIS`, and the
  grid's `columns` (2, 3 or 4).
- `SPEC_VERSION` and the input's `schemaVersion` move only in a major. `GeneratedSpec` gains no
  fields in 1.x, because every field is required-nullable for structured output. `ComponentSpec` can
  gain optional metadata fields in a minor, and older readers strip them.
- An older `parseComponentSpec` rejects a degraded reason added later. Upgrade the code that reads
  specs together with the code that writes them. The same goes for products: an older
  `productSchema` rejects a product carrying a field added later, such as `itemGroupId`.

## What can change in a minor

- **Cache keys and prompt wording.** This covers which requests share an entry, too. The CHANGELOG
  says when. Expect one miss per key and re-run your warm-up job. A patch moves keys only for a
  security fix. A change that splits cohorts finer, and so makes more calls, is a minor with a cost
  note. An entry core can't parse counts as a miss and gets overwritten, so an old entry never breaks
  a page.
- **Copy rudra-js writes itself.** That's fallback headlines, rationale, the selector's reason lines,
  and a2ui's `RUDRA_RECOMMENDATIONS_INSTRUCTIONS` and `.describe()` hints. It changes in a minor
  with a CHANGELOG line, and in a patch only to remove a claim core can't back. Export names, basis
  names and types stay covered.
- **Diagnostic text.** `GenerationEvent.violations`, attested's `Finding.reason` and the anthropic
  error messages are log text, and their wording can change in any release. Match on
  `degradedReason`, on `layer` and `token`, and on `instanceof Error`, not on the wording.
- **The claim screen.** Built-in phrases, patterns and look-alike tables can grow in any release,
  because each addition is a safety fix. Letting through something the built-in screen used to catch
  is a minor with its own CHANGELOG entry. Anything that makes your `bannedPhrases` catch less, or
  your `allowedPhrases` forgive more, is a major. A look-alike addition counts as a safety fix even
  when it changes what your own lists match. A stricter screen can turn a cached cohort spec into a
  fallback, because every cache hit re-runs the check.
- **Rendered markup.** Class names and `data-rudra-*` names are covered, and each class stays inside
  its block's root class. Tags, heading levels, nesting and whitespace can change in a minor with a
  CHANGELOG note.
- **a2ui's A2UI-facing parts.** These follow A2UI, not semver:
  - the `@a2ui/*` peer range
  - the A2UI protocol version and the message shape `buildRecommendationMessages` emits (`version`,
    the default `catalogId`, the `A2uiMessage[]` return type)
  - the A2UI and zod 3 types reachable from `rudraRecommendationsApi.schema` and from
    `createRudraRecommendationsComponent`'s return type

  They change in a minor with a CHANGELOG entry and a new install line. Everything else in a2ui is
  under semver. If A2UI forces a break a minor can't absorb, all five packages move to the next
  major together.

## Platforms

- **Node.** A line past upstream end of life can be dropped in a minor, announced one minor ahead.
  Node 22 reaches end of life on 2027-04-30.
- **React.** Adding a supported major is a minor. Dropping one is a major.
- **TypeScript.** Tested on TypeScript 5.5 (the floor) and TypeScript 7. The floor rises in a minor
  only past versions more than two years old.
- **Module resolution.** `nodenext` and `bundler` are supported. `node10` is best effort.
- **Browsers.** ES2022 for core's `./schemas`, react and a2ui. Raising that target is a major.
- **zod.** 1.x is built on zod 4, apart from a2ui's A2UI-facing zod 3 types above. Moving to a new
  zod major is a rudra-js major. Small shifts in inferred types or JSON Schema output between zod 4
  minors aren't a rudra-js break.

## Deprecation

Something is deprecated in a minor once its replacement has shipped, with an `@deprecated` tag and a
CHANGELOG "Deprecated" entry. It's removed only in the next major.

## Support

The latest 1.x minor gets fixes. When 2.0 ships, the last 1.x minor gets security fixes for 6 months.
