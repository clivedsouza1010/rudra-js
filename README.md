# [rudra-js](https://rudrajs.com) &middot; [![GitHub license](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/clivedsouza1010/rudra-js/blob/main/LICENSE) [![npm version](https://img.shields.io/npm/v/@rudra-js/core.svg?style=flat)](https://www.npmjs.com/package/@rudra-js/core) [![demo page](https://img.shields.io/badge/demo_page-link-blue)](https://demo.rudrajs.com/product/RJ-00001?shopper=S-0001)

rudra-js is an open-source TypeScript library for generating dynamic product recommendations.

You pass a tracking input to the generator and rudra-js does all the work.

- It sends the sanitized data to an LLM (Large Language Model), but only if you have configured a provider.
- The model will then come back with one recommendation block for a product page.
- rudra-js checks all of it against your catalog, then React renders it.

The point of all this is to stop the model from writing the HTML itself, since that can lead to fake prices or to products you don't even sell. Instead the model returns a spec made up only of fields the library defines. It's free to pick a layout and write a headline, but there's no place in the spec for prices, names or links. So it has to use SKUs from the products you provided.

![The demo's product page for a made-up outdoor store, with a gallery, a buy box and the first recommendation section. In that section the line under the heading and the cards marked Featured are the model's. The products, their order and the line under each are core's picks, and every title, price and image comes from the demo's catalog.](docs/demo.png)

`@rudra-js/react` turns the spec into HTML by pulling the real details of the products from your catalog at render time. Anything the model wrote gets escaped.

rudra-js also runs four checks on the words the model produces. The first looks for patterns around prices, ratings and stock. Another checks that any digits match something from your input, like a category or a tag. The third is a list of claims that have no numbers, like "top pick". The last one looks for lines about what the shopper did, like "because you viewed trail shoes", and drops them when no signal backs them.

Fields that fail will be dropped. Even so, some rewordings can get past if they avoid the lists. Numbers spelled out in words will also get past the digit check. That is why the main protection is that the model never sees a price and has nowhere to put one anyway. If you render the block on the server, it will be part of the first HTML response. This means crawlers will see it without needing JavaScript.

On our benchmark the default mode makes fewer model calls than generating per shopper.

There are some things rudra-js won't do. It won't learn from the behaviour of other shoppers or run A/B tests. It also won't report clicks or sales per block or give you a chat UI. You'll need to bring the products it can choose from. If you already use a recommender to pick those, you can keep its order in grids and carousels: see [bringing your own ranking](packages/core/README.md#bringing-your-own-ranking). In the core README you can also see how to [join clicks to a block](packages/core/README.md#joining-clicks-to-the-block) and [compare two setups](packages/core/README.md#comparing-two-setups) in your own stack.

> **Status: `1.3.1`.** The public API follows semver. [VERSIONING.md](VERSIONING.md) says what that covers and what can still change in a minor.

## Getting started

You don't need an API key if you skip the provider, because `@rudra-js/core` just builds the block itself. It's always the same block for the same input.

```sh
npm install @rudra-js/core@latest @rudra-js/react@latest @rudra-js/attested@latest
```

```tsx
import { createComponentGenerator, parseTrackingInput } from '@rudra-js/core';
import { RudraComponent } from '@rudra-js/react';

const catalog = [
  { sku: 'A-1', title: 'Cast iron skillet', category: 'Cookware', price: 39, currency: 'USD' },
  { sku: 'A-2', title: 'Enamel dutch oven', category: 'Cookware', price: 89, currency: 'USD' },
  { sku: 'A-3', title: 'Chef knife', category: 'Knives', price: 55, currency: 'USD' },
];

// Passing no provider means no API key.
// Core builds the block itself, and the same input always gives the same block.
// Create the generator once, so every request shares its cache.
const generator = createComponentGenerator({ provider: null });

async function recommendations() {
  // Parsing fills in what you left out and rejects anything that doesn't belong.
  // Always pass the parsed candidates to the renderer, not your raw objects.
  const input = parseTrackingInput({
    user: { id: 'shopper-1' },
    context: { surface: 'pdp', currentSku: 'A-1', currentCategory: 'Cookware' },
    candidates: catalog,
    signals: { cart: [{ sku: 'A-2', at: Date.now() }] },
  });

  const spec = await generator.generate(input);

  return <RudraComponent spec={spec} products={input.candidates} locale="en-US" />;
}
```

In this sample the shopper looking at the skillet with the dutch oven already in their cart will be shown the knife, under the heading "Goes with your cart". They won't be shown the skillet they're viewing or the dutch oven in their cart. No model will be asked and nothing will be billed.

In Next.js, just add `export default recommendations` at the bottom of the sample to turn it into a page.

New Next.js apps from `create-next-app` have Cache Components turned on. This will stop the build with "Next.js encountered the unstable value `Date.now()` while prerendering", since the sample and `generate` read the clock while the page renders. To fix it, you can create the app with `npx create-next-app@latest my-app --yes --no-cache-components`. You can also delete `cacheComponents: true` and `partialPrefetching: true` from `next.config.ts`. There's more in the
[quick start](https://rudrajs.com/learn/quick-start#cache-components).

To add a model, add [`@rudra-js/anthropic`](packages/anthropic) or [`@rudra-js/openai`](packages/openai) and pass it as the
`provider`. It will then do the wording and layout, but core still picks the products from your candidates on each request.

You can also set `waitForModel: false` to have the page serve a fallback right away and have the model's result cached for later.
There's more on this in [Keeping the model off the page](packages/core#keeping-the-model-off-the-page).

Read [Running it in a regulated shop](packages/core#running-it-in-a-regulated-shop) first if you're going to be sending real shopper traffic.

You don't have to use either adapter. Any model can be put behind the small interface
described in [Any provider](packages/core#any-provider).

Add [`@rudra-js/a2ui`](packages/a2ui) as well if your pages are built by an [A2UI](https://a2ui.org) agent.

## Packages

| Package                                     | What it does                                                                                                                                                                    |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@rudra-js/core`](packages/core)           | The schemas and logic that turn a tracking input into a spec you can render in your code. The spec is checked with `@rudra-js/attested`.                                        |
| [`@rudra-js/react`](packages/react)         | Renders the spec with React, on the server or in the browser.                                                                                                                   |
| [`@rudra-js/anthropic`](packages/anthropic) | Connector to the Anthropic API.                                                                                                                                                 |
| [`@rudra-js/openai`](packages/openai)       | Connector to the OpenAI API and to other servers that speak its Chat Completions format.                                                                                        |
| [`@rudra-js/attested`](packages/attested)   | checks the model output against the app facts.                                                                                                                                  |
| [`@rudra-js/a2ui`](packages/a2ui)           | Puts the block in an [A2UI](https://a2ui.org) interface: an agent places it in React, or your server sends it to any other A2UI renderer. Your server still picks the products. |

## Development

To work on this repo you'll need Node `>=22.12`.

```sh
nvm use
npm ci

npm run check        # all six of the below, in order

npm run build        # tsc -b across the workspace
npm run typecheck    # includes test files, which the build does not
npm run lint
npm run format:check
npm test
npm run verify:consumer   # packs every package and uses them from outside the repo
```

You can see the cost of each generation mode under a stub model by running `ANTHROPIC_API_KEY= RUDRA_REPLAY_ONLY=1 npm run bench`. [bench/README.md](bench/README.md) explains
the columns.

There's also a second job to build the demo and check that a crawler still sees the block as part of the page. Because CI doesn't set `RUDRA_DEMO_MODE`, the demo will replay. That job runs the plain build:

```sh
npm run build --workspace @rudra-js/example-demo
npm run verify:crawlable
```

It's safe to run that build locally on its own, because building doesn't call a model. Serving the
demo will only spend money with `RUDRA_DEMO_MODE=record`. To make that a rule and not just a
default, use this prefix:

```sh
ANTHROPIC_API_KEY= RUDRA_REPLAY_ONLY=1 npm run build --workspace @rudra-js/example-demo
```

## Example

[`examples/demo`](examples/demo) is a small Next.js site. It asks for four recommendation sections and renders them on the server. Because the transcripts are committed, a replay will show the model's answers instead of core's picks.

You can run it locally to see the page. Recordings are safe as long as they only use demo data.

```sh
npm run dev --workspace @rudra-js/example-demo
# then visit http://localhost:3000/product/RJ-00001?shopper=S-0001
```

To record new ones, you'll have to set the demo mode to record. That will actually call the model and spend money.

```sh
RUDRA_DEMO_MODE=record npm run dev --workspace @rudra-js/example-demo
```

There are more details in [`examples/demo/README.md`](examples/demo/README.md).

## Getting help

- **Bugs, Questions and ideas**: open an [issue](https://github.com/clivedsouza1010/rudra-js/issues).
- **Vulnerabilities**: report these privately (see [SECURITY.md](./SECURITY.md)).

## Contributing

The main purpose of this repo is to keep improving rudra-js and make it easier to use. [CONTRIBUTING.md](./CONTRIBUTING.md) covers setup and the scope the project holds to. It also covers the naming and testing conventions. We expect everyone taking part
to follow the [code of conduct](./CODE_OF_CONDUCT.md).

## Patent

Patent pending in the US. A provisional application for the cohort caching
design — the coupled cache key and prompt projection in
[`spec-cache.ts`](packages/core/src/spec-cache.ts) — was filed on 20 September
2026, application 64/158,649.

This doesn't change how you can use rudra-js. The code is MIT and stays MIT. The
application was filed defensively, so that nobody else patents the design and
comes after the people using it. A provisional isn't examined and may never
become a granted patent.

## Licence

[MIT](./LICENSE) © Clive Dsouza
