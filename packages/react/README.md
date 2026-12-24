# @rudra-js/react

This package is part of [rudra-js](https://rudrajs.com), an open-source TypeScript library (MIT) you
install from npm. With rudra-js, a language model designs one product-recommendation block for a
page in your shop by picking the layout and writing the words. rudra-js checks the model's output
against your catalog before React renders the block with your own titles and prices. rudra-js is not
a hosted platform, a visual or low-code app builder, or a workspace you sign up for.

This package renders a spec with React 18 or 19. The spec is a description of the block that
[`@rudra-js/core`](https://github.com/clivedsouza1010/rudra-js/tree/main/packages/core) generates.

All the components are just plain functions with no hooks, state or effects. They can be rendered:

- with `renderToString`
- in a client-rendered app
- as Server Components, where supported (like the Next.js App Router)

When the recommendations are rendered on the server, they will be part of the first HTML response
and won't need any client JavaScript. Unlike a client-fetched recommendation rail, they don't show
up late. Crawlers that don't run JavaScript will also see them.

You can read more about [`RudraComponent`](https://rudrajs.com/reference/react/RudraComponent) and
[`extendRegistry`](https://rudrajs.com/reference/react/extendRegistry) on rudrajs.com.

## Install

```sh
npm install @rudra-js/react@latest @rudra-js/core@latest @rudra-js/attested@latest react react-dom
```

You will need to use this same command to install or to upgrade, even if your app already uses
rudra-js.

- If your app also uses `@rudra-js/anthropic` or `@rudra-js/openai`, you have to add it to the
  command as well, with `@latest`.
- If your app uses `@rudra-js/a2ui`, you have to use the install line from that package's README
  instead. That line names the A2UI packages too, at the exact versions to use.

You have to keep `@latest` on all of the `@rudra-js` packages. They are published together. For each
package, the peer ranges on the others start at its own minor. If you give npm a bare name, it will
stay inside the range that is in your `package.json`. This means a `^1` range never crosses a major.
Leave out `@latest` and you can get an `ERESOLVE` from a package left on an old major, or from a
core pinned to an exact version.

You need to leave `react` and `react-dom` without a version. It's how npm and pnpm keep a React 18
app on 18. But do name both, because npm will then move each to the newest release in its range. In
React 19, a `react-dom` at a different version from `react` won't load.

`@rudra-js/core` and `react` are peer dependencies. Your spec comes from your copy of core. This
package's elements have to come from your app's copy of React. If two copies of core have
different types, `spec` or another prop can fail its type check. With two copies of React, React
can refuse to render the component tree.

`@rudra-js/attested` is core's peer dependency. npm and pnpm will add it for you, but Yarn won't.
Yarn will move a bare name to its latest version though, so with Yarn, leave `react` and
`react-dom` out of the command if your app already has React.

```tsx
import { RudraComponent } from '@rudra-js/react';

<RudraComponent spec={spec} products={catalog} locale="en-GB" />;
```

`spec` is the value returned by `createComponentGenerator().generate()`. `products` is your catalog.

## What comes from where

It's up to the model to decide the layout of the block and the words in it. All of the facts about a
product will be read from your catalog when the page is served. Anything the model wrote will be
rendered as escaped text.

| Decided by the model                                                | Decided by your catalog |
| ------------------------------------------------------------------- | ----------------------- |
| Which layout, in what order                                         | Every product title     |
| Tone, headline, the words in each block                             | Every price             |
| Only in per-shopper mode: which products, and how each is described | Every image and link    |

By default you get cohort mode: shoppers who look alike share a spec. In this mode, core will fill
in the products and their order for each request. It will also write the reason under each product
and drop any badge the model wrote. If you set `generation: 'per-shopper'`, the model will make
those picks itself. In both modes, it's the model that chooses the product a hero names. For the
full split, see
[What the model decides, by mode](https://github.com/clivedsouza1010/rudra-js/tree/main/packages/core#what-the-model-decides-by-mode).

The spec has no field for a title, a price, an image or a URL. The component looks each product up
in `products` instead, by a SKU that core has already checked.

**Validate `products` with `productSchema` from `@rudra-js/core`**. The candidate products you sent
to core have already passed this schema. But this prop is a second way for data to get to the page.
Validate it with the same version of core that parsed the candidates, because an older
`productSchema` will reject a field that was added later, such as `itemGroupId`.

`imageUrl` ends up in an `<img src>`. `productSchema` rejects a protocol-relative URL such as
`//evil.example/pixel.png`. It will also reject a `data:` URL. Because the schema reads a path the
way a browser does, it will also reject `/\evil.example/pixel.png` and the same trick written with a
tab or a newline in it. In a browser, all of these resolve to someone else's host. React blocks a
`javascript:` URL by itself, but it won't block any of these.

Rendering will throw an error if a price isn't a finite number.

Any row with `isInStock: false` will be treated as if it isn't there. Its cards will be dropped. A
hero that names it will lose its link. A bundle that has it as a member will disappear. Custom
renderers see it the same way, because `context.products.get` returns `undefined` for it. Core will
only name products that were in stock in the data you sent it. But because this catalog is read
later, it may be the fresher of the two.

## Styling

There is no CSS in this package. Without styles, the block will render as a single run-on line. All
of the card elements are inline. This means the parts of a card will sit on a single line with
spaces in between. There is nothing to separate a card from the next. You style it from there.

For a working stylesheet, see `examples/demo/public/demo-styles.css`. It only uses the classes and
attributes listed in the tables below. It can be copied as a starting point, but it isn't a
supported API. The demo applies it by default. If you add `?styles=off`, you can see the raw markup.

All of the elements the component renders have a class. Here is the full list:

| Where          | Classes                                                                                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The wrapper    | `.rudra`, `.rudra__header`, `.rudra__headline`, `.rudra__subheadline`, `.rudra__rationale`                                                                                                                 |
| A hero         | `.rudra-hero`, `.rudra-hero__headline`, `.rudra-hero__body`, `.rudra-hero__link`, `.rudra-hero__price`, `.rudra-hero__cta`                                                                                 |
| A grid         | `.rudra-grid`, `.rudra-grid__title`, `.rudra-grid__items`                                                                                                                                                  |
| A carousel     | `.rudra-carousel`, `.rudra-carousel__title`, `.rudra-carousel__track`                                                                                                                                      |
| A banner       | `.rudra-banner`, `.rudra-banner__text`, `.rudra-banner__cta`                                                                                                                                               |
| A copy block   | `.rudra-copy`, `.rudra-copy__title`, `.rudra-copy__body`                                                                                                                                                   |
| A bundle       | `.rudra-bundle`, `.rudra-bundle__label`, `.rudra-bundle__title`, `.rudra-bundle__body`, `.rudra-bundle__items`, `.rudra-bundle__item`, `.rudra-bundle__link`, `.rudra-bundle__price`, `.rudra-bundle__cta` |
| A product card | `.rudra-card`, `.rudra-card--featured`, `.rudra-card__image`, `.rudra-card__body`, `.rudra-card__title`, `.rudra-card__price`, `.rudra-card__reason`, `.rudra-card__badge`                                 |

A few notes on those:

- `.rudra__rationale` appears only under `hasDiagnostics`.
- `.rudra-bundle__label` holds your name for the set. It's only there for a bundle you gave a
  `label` to.
- Your `className` will be added next to `rudra`, never in place of it, to keep the child classes
  working.
- `.rudra-carousel__track` is meant to be scrolled horizontally. That is why it needs
  `overflow-x: auto`. There is no JavaScript to scroll it for you.
- `.rudra-card--featured` is applied alongside `.rudra-card`. To layer it on top, write the
  `.rudra-card--featured { ... }` rule after the base rule.

`.rudra-banner__cta` is plain text. `.rudra-bundle__cta` is plain text by default, or an `<a>` link
carrying `data-rudra-bundle` when you supply `hrefForBundle`. Don't style a plain-text call to
action as a button unless it links somewhere or a renderer of your own wraps it in one. For the
hero, the call to action sits inside the product link. This means the hero's call to action is
clickable.

All of the cards in a carousel are links. If you tab from card to card, the track will scroll. This
way you can use the carousel by keyboard, even with the scrollbar hidden.

Class names and `data-rudra-*` names are covered by semver. Classes will also stay inside the root
class of their block. `data-rudra-degraded` can gain values in a minor. Tags, heading levels,
nesting and whitespace can also change in a minor, with a CHANGELOG note. See
[VERSIONING.md](https://github.com/clivedsouza1010/rudra-js/blob/main/VERSIONING.md).

### Attributes

You will also find the model's decisions in the markup, as attributes that can be used for styling
or for analytics.

| Attribute                | On                             | Value                                                         |
| ------------------------ | ------------------------------ | ------------------------------------------------------------- |
| `data-rudra-slot`        | the wrapper                    | The slot the spec was generated for                           |
| `data-rudra-source`      | the wrapper                    | `llm`, `cache` or `fallback`                                  |
| `data-rudra-tone`        | the wrapper                    | The tone the model chose for the component                    |
| `data-rudra-banner-tone` | a banner                       | A banner's own tone, a different vocabulary from the above    |
| `data-rudra-columns`     | a grid                         | The column count the model chose                              |
| `data-rudra-sku`         | a card, hero link, bundle item | The product, for click attribution                            |
| `data-rudra-bundle`      | a bundle CTA link              | The bundle id, when `hrefForBundle` turns the CTA into a link |
| `data-rudra-basis`       | a card                         | Why the product was picked: `most_viewed`, `popular`, …       |

`data-rudra-source` is always there. This lets you read the cache hit rate and the fallback share
straight from a rendered page. Anything more specific is only added if you set `hasDiagnostics`,
because it tells a visitor what you run and when it's failing:

| Attribute               | On          | Value                                                                                                                                |
| ----------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `data-rudra-provider`   | the wrapper | The model vendor, or `none`                                                                                                          |
| `data-rudra-model`      | the wrapper | The model name, or `none`                                                                                                            |
| `data-rudra-latency-ms` | the wrapper | How long generation took                                                                                                             |
| `data-rudra-degraded`   | the wrapper | Why it fell back: `no-provider`, `provider-error`, `timeout`, `invalid-generation`, `unusable-on-serve`, `requested` or `not-cached` |

## Replacing a renderer

You can swap any block's renderer for a component from your design system. Only the drawing will
change. The spec and the block kinds the model picks from will stay as they are.

```tsx
import { RudraComponent, extendRegistry } from '@rudra-js/react';

const registry = extendRegistry({
  grid: ({ block, context }) => <MyProductGrid items={block.items} context={context} />,
});

<RudraComponent spec={spec} products={catalog} registry={registry} />;
```

If a grid, carousel or bundle block has nothing left in your catalog, it will be dropped before any
renderer runs, yours or ours. The rest of the blocks will be rendered as usual. Banner and copy
blocks will always reach the renderer because they don't depend on the catalog. Heroes without a
headline or body will need an in-stock SKU in your catalog to get there.

## Props

| Prop                | Notes                                                                                                                                                                                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spec`              | Required. From `@rudra-js/core`.                                                                                                                                                                                                               |
| `products`          | Required. A list of products, or anything keyed by SKU. See below, and the `productSchema` warning above.                                                                                                                                      |
| `bundles`           | The sets your shop sells together. Only needed if a spec can carry a bundle block.                                                                                                                                                             |
| `registry`          | Replaces some or all of the block renderers.                                                                                                                                                                                                   |
| `hrefForSku`        | Defaults to `/product/{sku}`, URL-encoded.                                                                                                                                                                                                     |
| `hrefForBundle`     | Optional `(bundle) => string \| undefined`. Turns a bundle's call to action into a link when it returns a non-empty URL; otherwise `.rudra-bundle__cta` stays plain text.                                                                      |
| `formatPrice`       | Formats product prices, not bundle prices. Defaults to `Intl.NumberFormat`, which knows how many decimal places each currency wants.                                                                                                           |
| `formatBundlePrice` | Formats a bundle's own price, in the currency the shop put on the set. Defaults to `Intl.NumberFormat`, like `formatPrice`. The price and its currency come from the same bundle object, so members priced in another currency change nothing. |
| `locale`            | Sets how prices are punctuated. Defaults to `spec.locale` when `context.locale` was explicitly set on the request, and falls back to the runtime's default locale when neither is given.                                                       |
| `hasDiagnostics`    | Adds the provider, the model name, the latency and the model's own reasoning to the markup. Off by default.                                                                                                                                    |
| `className`         | Added alongside `rudra`.                                                                                                                                                                                                                       |

### What `products` may be

`products` has to be a list of products, or anything keyed by SKU that answers `get(sku)` and
`has(sku)`. This means you can use a `Map`, or some index of your own. The renderers will only ever
call `get`. The component uses `has` to tell a keyed catalog from a list. If your catalog is too big
to copy into a `Map` on every request, pass a view of your store instead. A keyed catalog is typed
`ProductLookup`. Its `get(sku)` returns a `Product` or `undefined` and its `has(sku)` returns a
boolean. Any object with those two methods will type-check with no cast.

You can also pass a `Map` from a worker or a `node:vm` sandbox, even though it fails
`instanceof Map`.

Anything that's neither a list nor keyed will be refused right away, with an error that names the
prop. That includes a `Set` of products, a plain object and a `Map` that has been through JSON.

If there is nothing left to show, the component will render nothing at all. This is the case for a
spec that has no blocks. It's also the case for a spec whose products have all left your catalog
since it was generated.

### What `bundles` is

Just as `products` is your catalog, `bundles` is a list of the sets your shop sells together. As for
the model, it will only ask for a bundle block. It never makes up a set. It never sees a price
either.

You offer the sets, but it's core that picks which set fills each bundle block. It does this as the
page is served, after the spec has been generated. Core goes by what this shopper has in their
basket, has looked at or is browsing right now. After that, the spec will carry the id of the set
core picked. You supply the rest with this prop (the set's members, its price, the currency of that
price and your name for it) to give the component something to draw.

**Validate `bundles` with `bundleSchema` from `@rudra-js/core` and pass the same list you sent to
`parseTrackingInput`.** It's the list core checked before it picked a set:

- every member is in stock
- no member is a product the shopper disliked
- no member is the product the shopper is viewing
- no product shows up twice
- the whole set fits in what's left of `context.maxItems`, the most products the component may show

After this, core will give the renderer just the id that it chose. If you pass a stale or different
list here, you'll be drawing a set that none of those checks saw, under an id that was checked
against another list.

## Licence

[MIT](./LICENSE)
