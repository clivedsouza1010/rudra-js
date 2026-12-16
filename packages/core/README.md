# @rudra-js/core

This package is part of [rudra-js](https://rudrajs.com), an open-source
TypeScript library (MIT) you install from npm. With rudra-js, a language model
designs one product-recommendation block for a page in your shop: the model
picks the layout and writes the words. After rudra-js checks the model's reply
against your products, React renders the block with your own titles and prices.
To be clear, rudra-js is not a hosted platform, a visual or low-code app
builder, or a workspace you sign up for.

You give this package one page view:

- who the shopper is and what they've been doing
- the page they're on
- the products you're happy to show

You get back a spec. It's just data describing the block. Your model can write
the spec, or core can build one without a model. This also happens if the model
fails. Either way, core checks the spec against those products.

There's no React here: `@rudra-js/react` turns the spec into markup.

For more, see the guides and API reference on
[rudrajs.com](https://rudrajs.com).

## Install

```sh
npm install @rudra-js/core@latest @rudra-js/attested@latest
```

You can run this command in a new app or in an app that already uses rudra-js.
It's also how to upgrade.

If your app also has `@rudra-js/react` or `@rudra-js/anthropic`, you need to add
them to the command with `@latest`. Each of these packages asks for a core at
least as new as its own minor release (`^1.2.0` for 1.2.x, or higher when a
patch needs a fix from core), so naming them all keeps them on the same release.
With the usual `^1` range, npm moves core up when a newer react or anthropic
needs it. If your `package.json` pins core to an exact version, that fails with
`ERESOLVE` instead.

If your app has `@rudra-js/a2ui`, you need to use the install line in the README
of that package instead. That line also names the A2UI packages, at the exact
versions to use.

Be sure to keep `@latest` on all the names. For a bare name, npm picks the
newest release inside the range your `package.json` already has, so a `^1`
range never crosses a major. Moving to a new major takes `@latest`. If a package
is left on the old major, the install can finish with only a warning, and the
next `npm install` or `npm ci` then fails with `ERESOLVE`.

You don't need to install `zod` yourself, because it's a dependency of this
package. The public API of this package _is_ zod schemas. If your zod 4 fits
this package's `zod` range, your app will share a single copy of zod with this
package. If your app's zod is below that range, it will get a second copy.

Apps on zod 3 will get their own copy next to ours, but the two copies don't
mix. Build on the exported schemas with their own methods
(`productSchema.array()`) instead of the methods of your zod
(`z.array(productSchema)`). Read `error.issues` instead of checking
`instanceof ZodError`.

`@rudra-js/anthropic` uses its own zod to write the tool schema sent to the
model. Because of this, the wording of the schema will shift a little between
zod releases. Before zod 4.5, a nullable field will be written as `anyOf`
instead of a type array, but both of these mean the same thing.

`@rudra-js/attested` is a peer dependency to make sure your app has exactly one
copy of its phrase list. None of its types appear in the public API of this
package and you never have to import it. If your app pins its own version, npm
will stop with an `ERESOLVE` you can see and fix. If you pin nothing, npm will
install a single copy at the top of the tree. All `@rudra-js` packages are
published to npm by a single tag at the same version. That's why these ranges
will always move together.

In browser code, import values from `@rudra-js/core/schemas` instead of
`@rudra-js/core`. It has `productSchema`, `bundleSchema`, `renderContextSchema`,
`FIELD_LIMITS`, `parseComponentSpec`, and the defaults a block uses for product
links, prices and stock. The main entry loads `node:crypto` to hash cache keys,
so keep it on the server. Types are the exception:
`import type { Product } from '@rudra-js/core'` is removed at build time, so
it's fine in browser code. Keep the `type` before the braces. With
`verbatimModuleSyntax`, `import { type Product }` stays in the build as an
import of the main entry.

## Running without a model

`createComponentGenerator` takes a `provider`. If you leave this out or pass
`null`, no model will be called and nothing will be billed:

```ts
const generator = createComponentGenerator({ provider: null });
const spec = await generator.generate(input);
```

This is a supported setting. It's what the benchmark compares the models
against. It's also the right setting to use until you've picked a provider.
`generate` returns a promise either way, to let your code keep its shape when
you add one.

Without a model, core will build the spec itself. In the rest of this README
that spec is called the fallback. It has exactly one **grid** block with a
headline from a fixed set of four: "You might also like", "Goes with your cart",
"Picked for you" and, when every product shown is a due purchase, "Buy it
again". If there's nothing left to show, it will have no blocks at all. This
will happen if no candidate is in stock, and also if all of the candidates are
ruled out for this shopper.

All the other block kinds (hero, carousel, banner, copy, bundle) only ever come
from a model. If you're wiring up bundles and none of them appear, this is why.
It isn't your catalog.

To render a spec you wrote yourself, still without a model, you can pass
`createFixedSpecProvider(spec)` as the provider. This will answer all requests
with that spec. Your spec will also go through the checks for a model's spec.
This means it will need a headline that passes the
[claim check](#what-the-host-must-supply) and also at least one product on show.
Otherwise you will get the fallback.

## Options

All the options of `createComponentGenerator` and what you get if you leave them
out.

| Option           | What it does                                                                                                                              | Default                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `provider`       | The model adapter. `null` runs without a model and bills nothing.                                                                         | `null`                    |
| `cache`          | Where generated specs live between requests. Pass `createNullSpecCache()` to keep none.                                                   | `createMemorySpecCache()` |
| `generation`     | `'cohort'` shares one spec between shoppers who look alike. `'per-shopper'` generates for each shopper.                                   | `'cohort'`                |
| `rank`           | `'signals'` orders products by the shopper's signals. `'given'` keeps the order you sent. In both, a due variant takes its group's place. | `'signals'`               |
| `modelTimeoutMs` | How long the model gets before core aborts the call. With `waitForModel: false` it's `30000`.                                             | `1500`                    |
| `cacheTimeoutMs` | How long a cache read gets. Then a waiting page asks the model. With `waitForModel: false`, none does.                                    | `50`                      |
| `waitForModel`   | `false` keeps the model out of the page request. See [below](#keeping-the-model-off-the-page).                                            | `true`                    |
| `waitUntil`      | Gets the cache write left running when the page is sent, and with `waitForModel: false` the model call.                                   | none                      |
| `onEvent`        | Called once per `generate`, and once per call behind a page. If your function throws, core ignores it.                                    | none                      |

The generator checks the timeouts, `generation` and `rank` when you create it.
It throws a `RangeError` naming the option if a timeout isn't a finite number
from 0 to 2147483647, or if `generation` or `rank` isn't one of the values in
the table.

## `tracking-input`

This is the boundary between your app and rudra-js. You own your tracking
pipeline and you just pass in a single JSON object per render. rudra-js collects
nothing and stores nothing. It doesn't aggregate anything either.

```ts
import { parseTrackingInput } from '@rudra-js/core';

const input = parseTrackingInput({
  user: { id: 'shopper-1' },
  context: { surface: 'pdp', currentSku: 'TR-102' },
  signals: {
    likes: [{ sku: 'TR-104' }],
    recentSearches: ['waterproof trail shoe'],
  },
  candidates: [
    {
      sku: 'TR-102',
      title: 'Switchback Trail Shoe GTX',
      category: 'Trail Running',
      price: 174,
      imageUrl: 'https://cdn.example.com/tr-102.png', // or '/images/tr-102.png'
    },
  ],
});
```

`parseTrackingInput` throws a `ZodError`. If you'd rather not catch it, you can
use `safeParseTrackingInput` to get a `TrackingInputResult` instead. You will
then be able to read `result.error.issues` without importing zod yourself.

### Cold start is not an error

Any payload with no `signals` block is a first-time visitor. All of the signal
lists will default to `[]`. You don't need a special case for it.

### What the host must supply

You need to send `user.id`, `context.surface` and at least one entry in
`candidates`. All SKUs must be unique.

`candidates` sets which products can reach the page. Core looks up all the SKUs
the model writes in that list. Any SKU that isn't in the list will be dropped
before anything renders.

If you send colours or sizes of one product as separate candidates, give them
the same `itemGroupId`. See [Colour and size variants](#colour-and-size-variants).

To show a product the shopper already bought, such as a refill that's due, mark
every purchase of it `buyAgain: true`. Keep sending the rest of their orders
too. An order you leave out no longer hides its product, and past orders feed
category interest. See [Buy it again](#buy-it-again).

Send `likes`, `dislikes`, `lastPurchased` and `cart` newest first. Core sorts
them by `at`, newest first. An entry without `at` counts as `at: 0`, so it sorts
after every real timestamp, and those entries keep the order you sent them in. `recentSearches` has no
`at`, so core keeps the entries at the front of the list. If you send it oldest
first, core keeps your oldest searches.

`bundles` is optional. These are the sets you sell together. Each of these has
your own price for the set and the currency of that price. It can also have your
own name for the set in its `label`. All the products in a set have to be
candidates as well. Bundle ids have to be unique and a set can't name a product
twice.

Because a set is placed whole, one of the checks works differently. A set may
hold something the shopper has already bought or has in the basket, even though
a grid or a carousel would drop that product. But the whole set will be blocked
if any member is:

- disliked by the shopper
- out of stock
- already on the page
- the product being looked at right now

That last rule has a cost. A "frequently bought together, including this item"
set will name the product of the page it sits on. It's then refused on exactly
the page you wrote it for. To get around this, you can leave that item out and
sell its companions as the set. That rejection will go away, but the other
checks will still apply.

If a bundle block is the only block the model asked for, refusing the set will
leave nothing to render. Then the fallback will take over.

The model _never_ picks a set and is never told a price. All it can do is ask
for a bundle block and write the words around it. Core picks which set to use as
the page is served, based on the shopper's basket, the products they've looked
at or what they're browsing right now.

The prompt tells the model to write about the offer and not the products in it.
It also tells the model never to say the set saves money, or by how much. If you
pass a `label`, this will render ahead of the model's words.

Core reads all of the words the model writes, to look for claims:

- the headline and the subheadline
- a hero
- a banner
- a block title
- the copy block
- the reason under a product
- the words around the set

Text you supplied is never read this way. All of these are your words: a product
title, a category and a bundle `label`.

Core drops any text that makes a claim it can't check. This README calls that
the claim check. There are three passes to it:

1. In the first pass, core looks for money, a customer score, a delivery date
   and a count of what's left.
2. In the second pass, core asks whether all the numerals in the sentence are
   ones you supplied.
3. In the third pass, core uses the phrase list of `@rudra-js/attested`. This
   catches claims with no number in them to check, like "top pick" and
   "customer favourite".

For example, the second pass will keep "a comfort rating of -5C" only if a `5`
turns up in a `tag` or a `category` name you sent. This pass compares the number
and not the string. A tag reading `5-pocket` will keep it just as surely as a
tag reading `-5C comfort`.

Tags and category names count because these are the strings core hands to the
model and lets it repeat. The model is also shown the `title` and `rating` of
each product, but neither of these can back a number, because the prompt tells
the model never to restate either. If you put your product's figures in `tags`,
these can be quoted by the model. If you leave these out, any figure the model
writes about them is made up and will be dropped.

Which strings count, exactly:

- Only candidates the model was shown. Any product that's out of stock or past
  the 60 core sends is a product the model never saw. Its tags back nothing.
- Not the `currentCategory` on the request. That's a string from this request
  and not a row of your catalog. There are also plenty of sites that pass a URL
  segment straight into it.
- A `reason` or a `badge` will sit under a named product. It's read against the
  tags and category of that product. All other fields are read against the tags
  and categories of all the candidates, pooled.

There are two things to know about the second pass. Pooled means pooled: a
`40 litre` tag on a product will back "take 40 off" in a headline about another
product. And nothing in this pass can know which quantity a tag was about.
That's why a tag holding a weight will back a price that has those digits in it.
This pass will prove the digits came from you, but it won't prove the sentence
is true.

In the first and third passes, core uses word lists. Word lists can miss a
claim. They aren't a guarantee in the way that checking a price against your
catalog is. For the second pass, the proof is narrower than it sounds: all of
the digits were yours. To this pass, a number written as a word isn't a number.
It can't see "four and a half stars" as a rating. It also can't read some
numerals, like a ½ or the K in "10K". Those will be dropped, not let through.

None of this is told to the model. In the prompt there's a ban on prices,
ratings, discounts, delivery dates and stock levels, but nothing about digits.
The model has no way to tell `3-season` (a tag you sent and fine to use) from
`2 litres` (which isn't). However much good text the check drops on your
catalog, nothing in the prompt can bring that down.

Some fields can't be null, like a headline or the text of a banner. If the check
drops text from one of these, it will empty the field instead. Banner and copy
blocks will then be dropped. For a hero, this will only happen if it has no
product either. An empty page headline makes the whole generation unusable.

That's the costly case. For example, the model might write
"Our 3 favourites for wet weather" when no candidate carries a 3. This headline
will be emptied. That makes the generation unusable and the fallback will
render. You will have paid for a model call just to throw it away. In cohort
mode the spec is cached before it's checked. This means all cache hits will
repeat the check and get the same fallback until the entry expires.

### Defaults

| Field                      | Default                    |
| -------------------------- | -------------------------- |
| `schemaVersion`            | `'1'`                      |
| `context.slot`             | `'recommendations'`        |
| `context.locale`           | `'en-US'`                  |
| `context.maxItems`         | `4`                        |
| `candidates[].currency`    | `'USD'`                    |
| `candidates[].isInStock`   | `true`                     |
| `candidates[].tags`        | `[]`                       |
| `signals.*`                | `[]`                       |
| `bundles`                  | `[]`                       |
| `bundles[].currency`       | `'USD'`                    |
| `mostViewed[].views`       | `1`                        |
| `lastPurchased[].quantity` | `1`                        |
| `lastPurchased[].buyAgain` | unset, the same as `false` |

`context.locale` has to be a single language tag, such as `en-US`. It can't be a
list or an `Accept-Language` header.

### Cohorts

By default, shoppers who look alike will share a single generated spec and the
products for each shopper are filled in per request. A group of look-alike
shoppers is called a cohort. It's set by:

- the shopper's segment
- the surface and the slot
- the locale
- the item count
- whether they have any history
- the category being browsed
- the category they lean towards

Only two of these come from the shopper's data: whether they have any history
and the category they lean towards. Who they are, their searches and the
products they liked or viewed are all left out. This lets many page views reuse
a single model call.

Candidate lists are also part of the cohort, because the model is shown those
products and writes about them. In most shops the candidates come from the page
and will be shared by all the people looking at it. If you pick candidates per
shopper, you'll get smaller cohorts, because each prompt really is personal.

The cache key is a hash of the exact prompt the model is sent. So it sees the
candidates the way the model does: the first 60 in stock, in the order you sent
them, each with its title, category, rating and tags. Two requests with the same
products in a different order get a spec each. A product that sells out or comes
back moves the key too, so the next request asks the model again. If your
ranking is personal and you order your candidates per shopper, each order makes
a cohort of its own. Send them in the same order to everyone who should share a
spec.

Prices, titles and stock will always be read from your catalog at render time.
This is to make sure a stale value never shows in those fields. A price or an
image never reaches the model, so changing one keeps the spec you have.

#### Lists that share a spec

Order isn't the only thing that splits a cohort. Anything that changes the part
of the list the model sees, the first 60 in stock, gives that request a key of
its own. These are the usual causes:

- **Leaving out the product on the page.** "The rest of this category" is a
  different list on every product page. Keep the product in, and send its SKU
  as `context.currentSku`. Core never shows that product, and cohort prompts
  leave the field out, so it doesn't split the key. Then every product page in
  the category can share one list and one spec. If the model made that product
  its hero, its own page shows the hero's headline and text with no product. If
  no other block on that page shows a product, the page gets the fallback
  instead, with `degradedReason: 'unusable-on-serve'`. Either way `onEvent`
  lists it in `violations`. Products with colours or sizes are a trade-off: core
  leaves out only the one SKU, so its other colours can show on its page.
  Leaving them out yourself, as
  [Colour and size variants](#colour-and-size-variants) suggests, makes a list
  per page again.
- **Taking the shopper out of shared data.** Co-view counts that leave out the
  shopper's own views are a different list for each shopper. Count them from
  everyone.
- **A list built for one product,** such as "nearest in price". This gives
  each product page its own key. That's fine, but each page fills on its own, so
  it's the kind of list that gains the most from a longer
  [`ttlMs`](#how-long-to-keep-entries).

#### Who can create a cohort

You supply all of the cohort fields above and each distinct value will make a
cohort of its own. This will cost you a fresh model call and also a slot in the
cache. If a visitor can choose any of these values, they can choose how many
calls you pay for. These are the three that go wrong:

- a `locale` copied straight out of `Accept-Language`
- a `currentCategory` read off a URL slug
- a `segment` built from a query parameter

There's room for 10,000 entries in the built-in cache. Once it's full, made-up
values will push out the cohorts your real shoppers were being served from.

You need to draw those fields from sets you control:

- your own locale list
- your own category ids
- your own segment labels

A cohort prompt leaves out the shopper's searches and signal lists, but those
three fields go in as written. If a visitor can set one, what they send reaches
your provider. The other cost will be the bill, plus a model round trip on a
page that was being served from cache.

To generate for each shopper instead, you can pass `generation: 'per-shopper'`.
The model will then pick the products too. Most shoppers will cost a call of
their own. Two share an entry only when their prompts match exactly, as two
first-time visitors on the same page can.

```ts
createComponentGenerator({ provider, generation: 'per-shopper' });
```

#### What you put in `segment`

In both modes, `segment` goes to the model exactly as you wrote it. The schema
takes any string of up to 128 characters. Stick to plain merchandising labels
like `lapsed`, `high-value`, `trial` or `wholesale`. Keep out anything that says
something protected about a person:

- health
- race
- ethnic origin
- religion or belief
- sex life or sexual orientation
- politics
- union membership
- biometric or genetic data

This also applies to `recentSearches`, `context.searchQuery` and
`interaction.type` in per-shopper mode. These three are shopper text and will be
sent as written. Anything a shopper types belongs to them, but the label you
give them is your choice.

### Limits

All free-text fields and all arrays have a cap, because your strings end up
inside a model prompt and you pay for a model per token. These caps are in
`FIELD_LIMITS`, which is exported. Validate against the same numbers instead of
finding them out from a rejection.

| Limit                | Value | Applies to                                                                         |
| -------------------- | ----- | ---------------------------------------------------------------------------------- |
| `identifier`         | 128   | `sku`, `category`, `itemGroupId`, `surface`, `slot`, `interaction.type`, meta keys |
| `shortText`          | 200   | `title`, `imageUrl`, `interaction.value`, meta values                              |
| `searchQuery`        | 200   | `context.searchQuery`, `recentSearches[]`                                          |
| `tag`                | 64    | `tags[]`                                                                           |
| `tagsPerProduct`     | 20    | `tags`                                                                             |
| `metaEntries`        | 50    | `interaction.meta`                                                                 |
| `signalsPerCategory` | 500   | each array under `signals`                                                         |
| `candidates`         | 200   | `candidates`                                                                       |
| `productsPerBundle`  | 5     | `bundles[].skus`, which also needs at least 2                                      |
| `bundles`            | 20    | `bundles`                                                                          |
| `localeTag`          | 35    | `context.locale`, which also has to be one language tag                            |
| `maxItems`           | 12    | `context.maxItems`, which also needs at least 1                                    |
| `reason`             | 120   | `candidates[].reason`, your own phrase for a product                               |

A product's `sku` and each of `bundles[].skus` must also be well-formed Unicode.
Half of a UTF-16 surrogate pair on its own is refused, because the default
product link runs the SKU through `encodeURIComponent`, and that throws on one.

Each cap bounds a single field on its own. Together they aren't a budget for the
whole prompt. Core doesn't count tokens either. The digest, the short summary of
the shopper and the page, trims signals instead of throwing. The prompt will
also be limited to 60 in-stock candidates. With long titles and tag lists, those
60 products can still be too much for a small model.

### Unknown fields are rejected

Any fixed-shape object is a `strictObject`. If you misspell `recentSearches`,
you'll get an error instead of a shopper who looks like a first-time visitor
with no sign of why. `interaction.meta` is the only open shape. It takes any
key, except the keys that would change a prototype instead of the object.

## Bringing your own ranking

By default core orders the products for you in cohort mode and in the fallback,
by scoring each candidate against the shopper's signals. You might already have
a recommender you trust:

- bought-together data
- an engine trained on your orders
- a merchandiser's hand-picked row

If you pass `rank: 'given'`, the order you sent will be kept for grids and
carousels in cohort mode and in the fallback. The one change is a due purchase
(see [Buy it again](#buy-it-again)), which takes the place of the first variant
in its `itemGroupId` group that this shopper can be shown. The hero's product
will still be picked by the model. In per-shopper mode the model will pick the
order too.

```ts
const generator = createComponentGenerator({ provider, rank: 'given' });
```

In cohort mode, a recommender that orders the candidates per shopper gives each
order a cohort of its own, and each cohort costs its own model call. See
[Cohorts](#cohorts). There are three ways to keep that bill down:

- Send the same candidates in the same order to every shopper on every page
  that should share an answer, and let core drop what one shopper can't be
  shown. See [Lists that share a spec](#lists-that-share-a-spec).
- Put what's personal in each product's `reason` (below). The model never sees
  a reason, so reasons that differ per shopper don't split a cohort.
- With `provider: null` no model is called, so an order per shopper costs
  nothing.

You keep the other checks either way. Core still drops anything the shopper
shouldn't be shown:

- out of stock
- already bought, unless you marked it due (see [Buy it again](#buy-it-again))
- in the basket
- disliked
- being looked at right now

These checks use the payload you sent and not a trimmed copy of it. This means
a shopper with a long order history is covered too. Each product will still have
a basis: this is a code like `most_viewed` to say why
it's shown. Core checks this basis against the shopper's real signals. All of
the model's text will still be read by the claim check.

There are six bases, but two of them prove less than their names suggest:

- `most_viewed` is checked against the SKUs they viewed.
- `similar_to_current` is checked against the category being browsed.
- `liked_category` is checked against the categories of products they've bought,
  liked, carted or viewed. Just standing on a category page doesn't count.
- `popular` claims nothing, whatever the name says. Core has no data on other
  shoppers, so its default line just names the category: "From Trail Running".
  The one exception is a purchase you marked due, where core's line is "You
  bought this before".
- `complements_cart` checks only that the basket isn't empty.
- `complements_purchase` checks only that the order history holds some product
  other than this one.

Of these, the two `complements_` bases are the weak ones, because nothing here
can know that a product goes with another. If a basis fails, the sentence and
the badge stating it are dropped too.

Candidates can also carry a `reason` (the phrase shown under the product). You
can use this if your ranking knows something the signals don't:

```ts
candidates: [
  {
    sku: 'A-2',
    title: 'Enamel dutch oven',
    category: 'Cookware',
    price: 89,
    reason: 'Bought together with your skillet',
  },
];
```

Any reason you supply is in your own words, like the title. It renders as
written and skips the claim check. But that only applies where this request
actually used it (the default `cohort` mode). In `per-shopper` mode the model
writes the reasons itself. All of these will be read by the claim check, even if
a reason reads the same as yours.

You don't have to supply a reason: core will state the basis for you from the
shopper's signals, like "More in Backpacks" or "Goes with what is in your cart".
These are core's words and not the model's. In `cohort` mode they also skip the
claim check.

### Letting older activity count for less

Whichever `rank` you use, you can change how much each signal counts. Each entry
in `likes`, `dislikes`, `lastPurchased`, `cart` and `mostViewed` takes an
optional `weight` from 0 to 1, and it defaults to 1. Core adds the signals up
into the shopper's interest in each category, and `weight` scales how much one
entry counts. An entry only counts toward a category if it has a `category` or
its SKU is one of the candidates. Past orders mostly aren't candidates, so send
their category, spelled the way your candidates spell it. A `category` on an
entry wins over the candidate's. To let older activity fade, lower the weight
with age:

```ts
const halfLifeMs = 30 * 24 * 60 * 60 * 1000;
const fade = (at: number) => Math.min(1, 0.5 ** ((Date.now() - at) / halfLifeMs));

const signals = {
  lastPurchased: orders.map((order) => ({
    sku: order.sku,
    category: order.category,
    at: order.at,
    weight: fade(order.at),
  })),
};
```

Here a purchase counts half as much after 30 days. If a SKU is in `mostViewed`
more than once, its views are added up, counted at the highest weight and
credited to the first `category` given, so send one entry per SKU.

With the default `rank: 'signals'`, category interest feeds core's ranking. With
either `rank` it also decides which category, if any, the fallback names, and
the reason core writes under a product. A `liked_category` basis can only name a
category among the shopper's six strongest. In cohort mode the strongest
category is part of the prompt, so a change in `weight` can move a shopper to
another cohort. In per-shopper mode the model is shown the categories in order.

That's all `weight` does. A product the shopper disliked, has in the basket or
bought (unless you marked it `buyAgain: true`) is still left out, whatever its
weight. A `most_viewed` basis counts views, not weight. Apart from the
`mostViewed` merge above, an entry with a weight of 0 adds nothing to category
interest. It can still decide which of two equally strong categories comes
first.

### Buy it again

Outside a set, core never shows a product the shopper already bought. That's
right for a tent, but not for running gels, coffee or contact lenses. To show a
purchase again, mark every entry for it `buyAgain: true`. In the example below,
`orders` is the shopper's order history, newest first. `reorderGapMs` maps each
SKU to how long it usually lasts, such as the median gap between repeat orders
of it, and `optedOutOfBuyAgain` is true for a shopper who turned this off.

`lastPurchased` takes at most 500 entries. A product with no purchase left in
the payload isn't hidden, and a due one loses its "You bought this before" line.
So trim for each `generate` call: keep the newest order of every product in that
call's `candidates`, then fill the rest newest first. A call has at most 200
candidates, so they always fit:

```ts
const forSale = new Set(candidates.map((product) => product.sku));
const newestOfEach = new Map<string, Order>();
for (const order of orders) {
  if (forSale.has(order.sku) && !newestOfEach.has(order.sku)) newestOfEach.set(order.sku, order);
}
const keep = new Set(newestOfEach.values());
let room = FIELD_LIMITS.signalsPerCategory - keep.size;
const sent = orders.filter((order) => keep.delete(order) || room-- > 0);

const signals = {
  lastPurchased: sent.map((order) => ({
    sku: order.sku,
    category: order.category,
    at: order.at,
    buyAgain:
      !optedOutOfBuyAgain && Date.now() - order.at >= (reorderGapMs.get(order.sku) ?? Infinity),
  })),
};
```

You decide when something is due. Core reads no clock, and it doesn't use `at`,
`quantity` or `price` for this. A purchase with `buyAgain: false`, or with no
flag, stays hidden as before. If the shopper bought a SKU more than once, every
entry for it needs the flag, so in the example above the newest order decides.
A thumbs-down, the basket, being out of stock and being the product looked at
right now still win over the flag.

Where core picks the products (cohort grids and carousels, and the fallback),
it writes "You bought this before" under a due product, with the basis
`popular`, unless you gave it a `reason`. If every product in the fallback is a
due purchase, its headline is "Buy it again".

There are two ways to use it:

- **The product is already in everyone's candidates.** Set the flag. Core can
  place it in grids and carousels in cohort mode and in the fallback, and a
  cohort hero that names it keeps it. With `rank: 'signals'` a due product often
  ranks near the top, because its category and tags match what the shopper
  bought. There's no cap, so several due products can fill a row under a
  headline the model wrote for the whole cohort. Use a row of its own to keep
  them apart.
- **A row of its own.** Give the row a generator with `provider: null` and
  `rank: 'given'`, and pass the shopper's due products as its candidates, with
  the shopper's signals trimmed against those candidates as above. No model is
  called and nothing is cached. If nothing is due, skip the row, because
  `generate` throws on an empty candidates list. Set the flag only in this row's
  payload. Send those purchases to every other slot without it, so the product
  stays hidden there outside a set.

```ts
const buyAgainRow = createComponentGenerator({ provider: null, rank: 'given' });
```

Don't add one shopper's due products to the candidates of a slot that calls a
model. Candidates go into the prompt and the cache key, so each shopper would
become a cohort of one, with a model call of their own.

In per-shopper mode the flag barely helps. The model is shown the eight products
the shopper bought most recently and told not to suggest them, and nothing tells
it what's due. So it never picks a product because it's due. When it does name a
due product, core keeps it, unless a variant of it was placed first.

Think about who else sees the screen. "You bought this before" tells anyone
looking what the shopper bought, and someone who bought a gift may not want it
offered back. Leave the flag off for a shopper who opted out, and on every order
of a product you know they once bought as a gift. For a shopper who opted out,
don't render a row of their due products at all.

### Colour and size variants

Core treats every SKU as its own product, so three colours of one shoe can take
three slots in a row. Give the variants of one product the same `itemGroupId`,
such as Google Merchant's `item_group_id` or your own product id. Core then
shows at most one product from each group across a spec's blocks:

```ts
candidates: [
  {
    sku: 'STR40-BLK',
    title: 'Strider 40, black',
    category: 'Running Shoes',
    price: 120,
    itemGroupId: 'STR40',
  },
  {
    sku: 'STR40-WHT',
    title: 'Strider 40, white',
    category: 'Running Shoes',
    price: 120,
    itemGroupId: 'STR40',
  },
  {
    sku: 'TMP9-BLK',
    title: 'Tempo 9, black',
    category: 'Running Shoes',
    price: 95,
    itemGroupId: 'TMP9',
  },
];
```

Which variant stays:

- With `rank: 'signals'`, the best-scored one, so a colour the shopper
  keeps coming back to wins.
- With `rank: 'given'`, the first one you sent that this shopper can be shown.
  The other products keep your order.
- In cohort mode, grids and carousels also skip variants of the hero's product
  and of the products in the set.
- In per-shopper mode the model picks, and core drops a second variant the way
  it drops a repeated SKU. It doesn't refill the slot, so the block gets
  shorter. A hero loses its product link if a variant of it was already placed.
- A set is skipped if it holds a variant of a product already placed. The
  products inside one set can be variants of each other.
- Where core picks the products (cohort grids and carousels, and the fallback),
  a purchase you marked `buyAgain: true` takes its group's place in either
  `rank`, so a sibling the shopper never bought can't push it out. If two in a
  group are due, the first in the order wins. A cohort hero or set that already
  shows a sibling keeps it, and the due one is left out. In per-shopper mode the
  first variant the model placed still wins.

Exclusions still go by SKU, so if a shopper bought the black pair, the white
pair can still show. Candidates without an `itemGroupId` are never grouped. The
model never sees `itemGroupId`, so it doesn't change cohorts or cache keys.
Each `generate` call is checked on its own, so two slots on one page can each
show a variant of the same product.

Two cases are yours to handle:

- **Variants of the product being looked at.** `context.currentSku` names only
  that SKU, so leave its other colours out of `candidates` yourself. That list
  is the same for every shopper on the page, so it doesn't split a cohort
  between shoppers. Each product page can then get a key of its own, as
  [Lists that share a spec](#lists-that-share-a-spec) explains.
- **An "also viewed" row.** A co-view list is already an order. Under the
  default `rank: 'signals'` core re-sorts it by its own score, and the category
  being browsed counts toward category interest, so products from that category
  climb to the top. Give that slot a generator of its own with
  `rank: 'given'` to keep your order.

## What the model sees

There are two generation modes and they send different things. Cohort is the
default.

### Cohort mode

- the surface and the slot
- the locale
- the segment, if set
- the category being browsed (`context.currentCategory`)
- the name of the category the shopper leans towards most, but not its score
- whether this shopper has no history at all (no likes, dislikes, purchases,
  basket items or views). Searches and other interactions don't count
- how many products the spec can place (`context.maxItems`)
- the candidate list: a line per product with its SKU, title, category, rating
  and tags

### Per-shopper mode

All of the above and also:

- the SKU being looked at right now
- the current search
- whether this is a returning shopper
- liked SKUs, and disliked SKUs
- purchased SKUs and what is in the basket
- most-viewed SKUs, each with its view count
- recent searches
- up to six categories they lean towards, strongest first
- other kinds of interaction, each with a count

### Left out of both

- `user.id`
- all timestamps (`at`). Core uses these to sort signals and then they're
  dropped
- dwell time (`dwellMs`). It's added up in the digest and left out of the prompt
- every price, and every currency
- `imageUrl`
- `interaction.value` and `interaction.meta`. The model is told which kinds of
  interaction happened and how often, but no more
- a candidate's `reason`
- a candidate's `itemGroupId`
- `buyAgain` on a purchase. In per-shopper mode a due product is listed with the
  purchased SKUs only if it's among the eight bought most recently

The candidate list will be trimmed before it's sent. Out-of-stock products will
be dropped and no more than 60 products will go, in the order you supplied.

The cache key hashes the prompt itself, so nothing the model is shown can be
left out of it. `spec-cache.test.ts` walks all the fields of the digest, to
check that each one either reaches the cohort prompt or is removed from it. A
new field added to the digest fails the typecheck there until someone gives it
a test value, and the walk then fails if the field reaches the cohort prompt
without being listed as part of the cohort.

## What the model decides, by mode

Here you can see what the model wrote and what will be replaced by core before
the page is served.

| Decision                           | Cohort, the default                     | Per-shopper                            |
| ---------------------------------- | --------------------------------------- | -------------------------------------- |
| Layout and block order             | The model                               | The model                              |
| Headline, subheadline, copy        | The model                               | The model                              |
| Emphasis per item                  | The model                               | The model                              |
| Badge text                         | Dropped, written for another product    | The model                              |
| Which products, and in what order  | Filled in per request, not by the model | The model, from your candidates        |
| The reason and basis per product   | Filled in per request, not by the model | The model, checked against the signals |
| Which bundle, of the ones you pass | Chosen per request, not by the model    | Chosen per request, not by the model   |

In cohort mode the grid and carousel items are filled in per request (best pick
first). That way, a spec written for one shopper will also fit the next.

But the hero is the exception. It keeps the product the model named, because its
headline and body were written about that product. If this product can't be
placed, core will drop the link and keep the words. It can't be placed if:

- this shopper can't see it: it's out of stock, not a candidate, disliked,
  already bought and not marked `buyAgain: true`, in the basket or being looked
  at
- an earlier block already placed it, or another product with its `itemGroupId`
- the item budget had run out by the time the hero was reached

## Any provider

There are three things to a provider:

```ts
export interface ComponentProvider {
  /** Short identifier recorded on every generated spec, e.g. 'anthropic'. */
  readonly name: string;
  /** Concrete model identifier, e.g. 'claude-opus-5'. */
  readonly model: string;
  generate(request: ProviderRequest): Promise<ProviderResult>;
}
```

`createComponentGenerator({ provider })` takes any object of that shape. This
might be a hosted API, a model you run yourself, a deployment inside your
tenancy or a recorded fixture. `@rudra-js/core` depends on no vendor SDK.
`@rudra-js/anthropic` is just one adapter and you don't have to use it.

An adapter takes its API key as an option. You can then choose where the key
comes from. `ANTHROPIC_API_KEY` is just the name the demo uses. No
package here reads the environment.

## The cache

By default `cache` is an in-process store. `createMemorySpecCache()` keeps an
entry for `ttlMs`. This defaults to 60,000 milliseconds (one minute). This store
will hold up to `maxEntries`, which defaults to 10,000. Once it's full, the
entry read longest ago will be the first to go.

An entry holds the generated spec, as the model returned it before any checks.
It also holds `generatedAt` (the epoch milliseconds of when the model produced
the spec). It doesn't hold a payload or a prompt.

In cohort mode an entry holds no shopper id and it's shared by all the shoppers
in the cohort. But there's an exception if the segment or candidates were picked
or ordered for one shopper. In per-shopper mode the model wrote the entry from
the signals of that shopper. Its text can then repeat them (a search term, for
instance) and the entry will be personal data until it's gone.

Expiry is checked when an entry is read. An expired entry will stay in memory
until it's read again or pushed out by a newer entry.

The cache interface is two methods and an optional third:

```ts
export interface SpecCache {
  get(key: string): Promise<CachedSpec | undefined>;
  set(key: string, cached: CachedSpec): Promise<void>;
  delete?(key: string): Promise<void>;
}
```

You can also pass a store of your own (Redis, Memcached or whatever you already
run) and it will keep entries on its own terms. It's up to you to declare to
your users what that store holds and for how long. That's not set by this
package. To store nothing at all, you can pass `createNullSpecCache()`.

A store all your servers share hands each of them the answers the others
stored, but not the model calls still running. Only pages that use the same
generator share a running call, so create the generator once per process. Until
an answer is in your store, each process that misses a key starts its own call.
So each fill, including after an entry expires, costs about one call per
process. A read that lags the write, or a write that takes over 5 seconds, can
add one more. Count each serverless instance as a process.

Cache keys can change in a minor release. So can which requests share an entry,
and the wording of the prompt. The CHANGELOG says when. Expect one miss per key
and re-run your [warm-up job](#building-specs-ahead-of-time) if you have one. If
core can't parse an entry, it counts as a miss and the entry gets overwritten,
so an old entry never breaks a page. The list of what the model sees in each
mode is under semver. A minor can drop a field from it, but sending a new field, or moving a per-shopper field into cohort
prompts, takes a major. See [VERSIONING.md](https://github.com/clivedsouza1010/rudra-js/blob/main/VERSIONING.md).

### How long to keep entries

An entry only saves a model call if the same key comes back before `ttlMs` runs
out. With the default minute, a key that's asked for less than once a minute
pays for a call every time.

In cohort mode, with segments and candidate lists that are the same for every
shopper, in the same order, you can keep entries for much longer:

```ts
const generator = createComponentGenerator({
  provider,
  cache: createMemorySpecCache({ ttlMs: 60 * 60_000 }),
});
```

A longer `ttlMs` doesn't serve copy written about an older list. The key is the
whole prompt, so a new title, category, rating or tag on one of the first 60 in
stock, or a product moving into or out of those 60, gives a new key and a new
call. Prices and images never reach the model, and prices, titles and stock are
read from your catalog at render time. Whatever the TTL, grid and carousel items
are filled in per request from your whole list, so they can include products
past the first 60 that the model never saw. See
[What the model decides, by mode](#what-the-model-decides-by-mode).

What a longer `ttlMs` costs:

- A bad answer stays up for longer. See
  [When a generation is wrong](#when-a-generation-is-wrong).
- The store holds more entries. Count the distinct `key` values in your
  `onEvent` log over one `ttlMs`, and keep `maxEntries` above that. A full
  store pushes entries out before they expire.
- Each process still fills its own memory store. With several servers, a
  [store they share](#the-cache) keeps one answer for all of them.

Keep `ttlMs` short when entries are about one shopper: in per-shopper mode, or
when a segment or candidate list was picked or ordered for one shopper. Those
entries are personal data until they're gone. See
[Running it in a regulated shop](#running-it-in-a-regulated-shop).

### When a generation is wrong

- If you pass `provider: null`, nothing new will be generated and all pages will
  render the fallback.
- If you shorten `ttlMs`, a bad entry will end sooner.
- If your store has `delete`, you can drop an entry by the `key` on its
  `GenerationEvent`. The next request will then generate again.

`createMemorySpecCache` writes an entry before `onEvent` runs. With a store like
Redis and the default `waitForModel: true`, core may still be writing the entry
when you delete it. Then pages on the same generator keep getting the old answer
until the write finishes, for up to 5 seconds. If the write reaches your store
after your delete, it puts the old answer back for as long as your store keeps
it. Core can't cancel a write, so this can happen even after 5 seconds. To
check, note the bad answer's `generatedAt`. It's on the spec `generate` returned
and on the stored entry. Wait the longest time a write to your store can take,
such as your client's timeout, then read the entry again. A read before then
proves nothing. If it has the same `generatedAt`, the old answer is back, so
delete it once more.

Core can't drop all the entries of a shopper for you, because nothing maps a
shopper to their keys. Per-shopper entries will end when they expire or when
newer entries push them out. You can also delete an entry by a `key` you kept.

## Keeping the model off the page

By default, a page that misses the cache waits for the model, for up to
`modelTimeoutMs`. Pass `waitForModel: false` and no page waits:

- On a hit, the page gets the cached spec, the same as before.
- On a miss, the page gets the fallback straight away and core asks the model
  behind it. The answer goes into the cache, so the next shopper in that cohort
  gets it.
- Pages that use the same generator and miss while that call runs share it.
  They don't start one each. Each process starts its own.

```ts
import { after } from 'next/server';

const generator = createComponentGenerator({
  provider,
  cache: sharedStore,
  waitForModel: false,
  waitUntil: after,
});
```

`waitUntil` gets the call that's still running when the page is sent. Serverless
hosts stop work once the response is out unless you hand it over. In Next.js,
pass `after`. On other Vercel functions, pass `waitUntil` from
`@vercel/functions`. A long-running Node server doesn't need it.

A few things work differently in this mode:

- `modelTimeoutMs` defaults to 30,000. The 1,500 default is a budget for a page
  that's waiting. A call cut off at 1.5 seconds never reaches the cache.
- Use a store all your servers share. The built-in store lives inside one
  process, so each serverless instance would fill its own copy.
- If the store can't be read (it throws, or takes longer than
  `cacheTimeoutMs`), the page gets the fallback and no call starts. A store that
  can't be read can't hand the answer to the next page either. If your store is
  only slow, raise `cacheTimeoutMs`.
- Pages that got the fallback this way say `degradedReason: 'not-cached'`.
- `generation: 'per-shopper'` throws. A per-shopper prompt changes with almost
  every view, so almost no call would reach a page.
- `createNullSpecCache()` throws too. Pages only get the answer from the cache,
  so with a store that keeps nothing no call would ever reach one.

### Building specs ahead of time

To have specs ready before the first shopper arrives, run a job that fills the
same store. The job uses an ordinary generator, which waits, with a longer
timeout:

```ts
const writes: Promise<void>[] = [];
const warmer = createComponentGenerator({
  provider,
  cache: {
    get: (key) => sharedStore.get(key),
    set: (key, cached) => {
      const write = sharedStore.set(key, cached);
      writes.push(write);
      return write;
    },
  },
  modelTimeoutMs: 60_000,
  cacheTimeoutMs: 5_000,
});

for (const page of productPages) {
  for (const segment of ['new', 'loyalty']) {
    await warmer.generate({
      user: { id: 'warm-up', segment },
      context: { surface: 'pdp', currentCategory: page.category },
      candidates: page.candidates,
    });
  }
}

await Promise.allSettled(writes);
```

`generate` returns without waiting for the store to save the answer. That's why
the job keeps each write and waits for all of them before it ends. Without that,
a host that stops the job as soon as it returns can lose the last few. `waitUntil`
gets the writes too, but core stops waiting on one after 5 seconds, so the job
keeps the store's own promise instead.

An input with no signals fills the cohort of shoppers with no history on that
page. Shoppers with history fall into a cohort by the category they lean
towards, and those fill in on their first view. A cohort that's already in the
store is a cache hit, so running the job again only pays for what changed. That's
what the longer `cacheTimeoutMs` is for: a read that runs out of time counts as
a miss and pays for the cohort again.

Each input has to match what the page sends: the same surface, slot, locale,
item count, segment and category, and the same candidates in the same order. The
job also has to use the same provider and model as your pages, on the same
version of `@rudra-js/core`. Both are part of the key, so a job on another model
fills entries no page reads. A
product that sells out or comes back moves the key, as
[Cohorts](#cohorts) explains. Run the job after stock changes, or let pages
fill the new key behind them. Your store also has to keep entries for longer
than the time between runs.

## Watching it in production

The generator never fails a render. If a provider has been down for a week, this
will only show up as plainer pages. To find out, you need to watch `onEvent`.
Each call to `generate` that gets past input validation reports exactly one
`GenerationEvent`. If a payload fails `parseTrackingInput`, it will throw
instead and report nothing.

With `waitForModel: false`, a call that starts behind a page reports one more
event when it ends, with `background: true`. That event rendered nothing. Its
`source` is `'llm'` if the answer went into the cache. Otherwise it's
`'fallback'`, with a `degradedReason` if the model failed, or with
`cache: 'error'` if the store refused the answer. A write gets 5 seconds, and one
that runs out shows as `cache: 'timeout'`. After a timeout, a provider error or a
failed write, `error` has what was thrown, and the next miss starts a new call.
The page's own event has `calledModel: false`.

These are the numbers to keep:

- **Fallback share.** This is the share of events with `source: 'fallback'`. Be
  sure to alert if it climbs. `degradedReason` will tell you which way the call
  failed. If the reason is `'provider-error'` or `'timeout'`, `error` has the
  value that was thrown. With `waitForModel: false`, count the page events and
  the `background: true` events apart. A provider that's down shows up in the
  second.
- **Cache hit rate.** `cache: 'hit'` over the events that have a `cache` field.
  Leave out events with `background: true`.
  A store that's down will show as `cache: 'error'` and a slow store as
  `cache: 'timeout'`. A broken store will then show up here and not just as a
  rising bill.
- **Spend.** This is the sum of `usage` over the events where `calledModel` is
  true. Any requests that joined a generation already in flight will carry the
  `usage` of that generation too. If you sum over all the events, this will
  count a call many times. Some of the calls the model answered are turned down
  by the adapter: a `max_tokens` stop, a refusal, no tool call or a reply that
  doesn't fit the schema. These were billed too, but they arrive as a
  `'provider-error'` with no `usage`. That's why your bill will be more than
  this sum.

`GenerationEvent.violations` is log text, and its wording can change in any
release. Match on `degradedReason`, `source` and `cache`, not on the words.
`degradedReason` and `cache` can gain values in a minor, so keep a default
branch.

### Joining clicks to the block

rudra-js doesn't record clicks. To see what a block earns, log what it showed
and join your own click data to that. The spec `generate` returns says what
core sent to the page:

```ts
const spec = await generator.generate(input);
const shown = spec.blocks.flatMap((block) => {
  if (block.kind === 'grid' || block.kind === 'carousel')
    return block.items.map((item) => item.sku);
  if (block.kind === 'hero' && block.sku) return [block.sku];
  if (block.kind === 'bundle' && block.bundleId) {
    return input.bundles?.find((bundle) => bundle.id === block.bundleId)?.skus ?? [];
  }
  return [];
});
track('rudra_shown', { slot: spec.slot, source: spec.source, shown });
```

Pass `@rudra-js/react` the same products and bundles you passed `generate`. If
they've changed, the page can differ from this list. It drops a card or the
hero's link when a product is gone, and a bundle when the bundle or one of its
products is gone. If you edited a bundle, it shows the new members. On the page,
its built-in renderers put the SKU on every card, hero link and bundle item, and
the slot on the wrapper around the whole block. See its
[attributes](https://github.com/clivedsouza1010/rudra-js/blob/main/packages/react/README.md#attributes).
If you replace a renderer, add `data-rudra-sku` yourself. Add your own page-view
id to both rows too, so a click joins the view it came from and not just the
slot.

```ts
document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const product = event.target.closest('[data-rudra-sku]');
  const wrapper = event.target.closest('[data-rudra-slot]');
  if (!product || !wrapper) return;
  track('rudra_click', {
    slot: wrapper.getAttribute('data-rudra-slot'),
    sku: product.getAttribute('data-rudra-sku'),
  });
});
```

`data-rudra-basis` on a card is a basis code like `most_viewed`, not your
`reason`. In cohort mode and in the fallback, core sets it. In per-shopper mode
the model picks it, and core keeps it only if the signals back it. Otherwise it
becomes `popular`. The line shown under a product is `reason` on its item in the
spec. Keep `source` with each row. On `fallback` rows core built the whole
block. On `llm` and `cache` rows the provider's spec set the layout, the
headline and block text, and the hero's product. That's the model's choice
unless the provider is one you wrote, like `createFixedSpecProvider`, so keep
the variant or `spec.provider` with each row as well. In cohort mode core still
fills grids and carousels, in its own order or in yours with `rank: 'given'`,
and the line under each product is core's or your `reason`. Core picks the
bundle in both modes. See [What the model decides, by
mode](#what-the-model-decides-by-mode).

Where core picks the products, a due purchase has the basis `popular`, the same
as a product core has nothing to say about. In per-shopper mode it keeps the
basis the model gave it, if the signals back it. To count repeat orders from a
block, join its SKUs to the purchases you flagged.

### Comparing two setups

rudra-js doesn't split traffic either. To compare two setups, such as a model
against no model, put each shopper in a variant in your own code and give each
variant its own generator:

```ts
const variants = {
  model: createComponentGenerator({ provider, onEvent: (event) => record('model', event) }),
  plain: createComponentGenerator({ provider: null, onEvent: (event) => record('plain', event) }),
};
const spec = await variants[variantFor(input.user.id)].generate(input);
```

Each generator reports its own events. If the variants don't share cache
entries (see below), the fallback share and spend come out per variant. Count
spend the way the list above says, over events where `calledModel` is true. Log
the variant with what the block showed, and your clicks split by variant too.
Create the generators once per process, like any generator, so pages of a
variant still share a model call.

A generator with `provider: null` never reads or writes the cache, so it can
share a store with the others. Two variants whose providers have the same `name`
and `model` share entries on one store, because the key comes from the prompt
and those two fields. For two specs you wrote (`createFixedSpecProvider` always
uses `fixed` and `none`), or one model run two ways, like `thinking` on and off,
each variant then shows the other's blocks. Variants that differ only in an
option like `rank` still show their own order, because core fills grids in
cohort mode as each page is served, but one variant's calls show up as the
other's cache hits. Give each variant its own store, or its own provider name:

```ts
const layoutB = { ...createFixedSpecProvider(specB), name: 'layout-b' };
```

### When the provider is down

Core never stores a provider error or a timeout, so during an outage the next
miss for a key calls the provider again. With the default `waitForModel: true`
that page may wait up to `modelTimeoutMs` before the fallback renders. To stop
calling a provider for a while after it fails, wrap it:

```ts
import { createComponentGenerator, type ComponentProvider } from '@rudra-js/core';

function withCooldown(provider: ComponentProvider, cooldownMs: number): ComponentProvider {
  let pausedUntil = 0;
  return {
    name: provider.name,
    model: provider.model,
    async generate(request) {
      if (Date.now() < pausedUntil) throw new Error(`${provider.name} paused after a failure`);
      try {
        return await provider.generate(request);
      } catch (error) {
        pausedUntil = Date.now() + cooldownMs;
        throw error;
      }
    },
  };
}

const generator = createComponentGenerator({ provider: withCooldown(provider, 30_000) });
```

Keep `name` and `model` as they are, so the cache keys don't change. While the
provider is paused, a page that misses gets the fallback at once. With
`waitForModel: true` its event says `degradedReason: 'provider-error'`. Each of
those pages starts a call of its own, so most of those events also say
`calledModel: true` with no `usage`, though nothing was sent. With
`waitForModel: false` the page event says `'not-cached'` as on any miss, and
the `'provider-error'` is on the `background: true` event. Either way `error`
is the one your wrapper threw, so you can tell a pause from a real failure.

This pauses on every error the provider throws, including an answer the adapter
turned down. A timeout starts the pause only if the provider stops when
`request.signal` aborts, which `@rudra-js/anthropic` does. A spec that comes
back but can't be used doesn't throw, so it doesn't pause. Each process keeps
its own pause. With `@rudra-js/anthropic` you can pass a `fetch` of your own
instead, and pause only on the status codes you choose, such as 429 and 5xx. A
hung call has no status code, so a `fetch` like that won't pause on timeouts.

## Running it in a regulated shop

This isn't legal advice. Which rules apply will depend on where you sell. To
help you answer the questions in a privacy or consumer-law review, this section
describes what the package does.

**What leaves your server.** Nothing, unless you pass a `provider` or a `cache`
that has its store somewhere else. With a provider, cohort mode will send the
page and locale, the category, the segment you set, the shopper's strongest
category, whether they have any history and the candidate products. That has no
shopper id, but it can still be personal data. Both the strongest category and
the history flag are taken from the shopper's data. Any segment will go to the
provider exactly as you wrote it. If you pick or order the candidate list per
shopper, this list is also about the shopper. Per-shopper mode will also send
the shopper's signals. You can see these lists under
[What the model sees](#what-the-model-sees). `user.id` is never sent in either
mode. The provider should be your processor, under a contract that says this.
For Anthropic, see the `@rudra-js/anthropic` README.

**A shopper who objects to profiling.** Leave `signals` and `user.segment` out
of their payload. In per-shopper mode, you also need to leave out
`context.searchQuery` and `user.isReturning`. They will be treated like a
first-time visitor, with a spec built just from the page and the catalog. With
those left out, `generateDeterministic(input)` can be used to get the same kind
of spec without calling the model or the cache. But if you call it with signals,
it will personalise.

**Deleting a shopper's data.** This package keeps nothing about a shopper except
the cache. In cohort mode an entry holds no shopper id and it's shared by all
the shoppers in the cohort. There's usually no single shopper's entry to delete.
But there's an exception if a cohort entry has a segment or candidate list
picked or ordered for one shopper. Like all per-shopper entries, it's about that
shopper. Nothing maps a shopper to their entries. That's why you need to keep
`ttlMs` short or pass `createNullSpecCache()`. `onEvent` sends no shopper id.
But in per-shopper mode its `key` is derived from the shopper's history.
`violations` can also name SKUs from a shopper's basket or purchases. Treat logs
of `onEvent` as personal data.

**Caching pages.** In its HTML, a personalised page will say things like "Goes
with your cart", "You looked at this recently" and "You bought this before".
Serve those pages with `Cache-Control: private` or `no-store`, to be sure a
shared cache never hands one shopper's page to another.

**Telling shoppers a model wrote the copy.** In the wrapper, `data-rudra-source`
says `llm` or `cache` if a model wrote the copy but `fallback` if it didn't.
This makes it a machine-readable marker you can build on, for example to show a
note. Whether you must label AI-written copy and how you do it will depend on
where you sell. In the EU, Article 50 of the AI Act is the rule to ask about.

**Claims.** All the copy on your page is your advertising, whoever wrote it. The
claim check catches prices, discounts, stock, ratings, delivery, urgency and
generic environmental claims. But it's just a list and rewordings get through.
You can read why in SECURITY.md and see the known ones in the tests. Any claim
it misses is still yours to stand behind.

**Children.** In the UK, the ICO's Children's Code covers any shop that
under-18s are more likely than not to use, not only a shop aimed at under-18s.
Its standard 12 asks for profiling to be off by default unless you can show a
compelling reason, judged by the child's best interests. It also asks for
safeguards when profiling is on. For a shop like that, don't use per-shopper
mode. For a shopper under 18, be sure to leave `signals` and `user.segment` out
of their payload unless they've switched personalisation on, as for a shopper
who objects to profiling. If you can't tell a shopper's age with confidence that
fits the risk, treat all shoppers as under 18. Just using cohort mode doesn't
turn profiling off. By default `rank: 'signals'` will still order products by
the shopper's signals in cohort mode and in the fallback, even with no provider.
Cohort mode will also still send their strongest category, whether they have any
history and any segment to the model.

**Marketplaces.** If other sellers list products on your site, EU platform rules
(Article 27 of the Digital Services Act) ask you to set out in your terms:

- your recommender's main parameters
- why they weigh as they do
- any options shoppers have to change them

This doesn't apply if you're a micro or small business. If shoppers can pick
between options, such as switching personalisation off, the control has to sit
where the products are shown.

Which parameters apply will depend on your mode and your `rank` setting:

- In cohort mode and in the fallback, `rank` sets the order. With
  `rank: 'given'` that's the order you sent. This means you will have to
  describe your own ranking.
- With `rank: 'signals'` the order comes from the shopper's category interest
  (the category they're browsing counts too), how often they've viewed a
  product, its rating and any tags it shares with products they've engaged with.
  Of these, category weighs most.
- In every mode, any `weight` you set on a signal changes how much it adds to
  category interest. That moves the `rank: 'signals'` order, the category the
  model is told about and the one core names in the fallback.
- If you send `itemGroupId`, at most one product from each group is shown in a
  recommendation, in every mode, though the products inside one set can be
  variants of each other. In cohort mode a variant the hero or the set shows is
  the one kept. Otherwise it's the best-scored one with `rank: 'signals'`, the
  first one you sent that the shopper can be shown with `rank: 'given'`, and in
  per-shopper mode the first one the model placed. Where core picks the
  products, a purchase you marked `buyAgain: true` takes its group's place.
- In per-shopper mode the model picks which candidates to show and in what
  order, from what's under [What the model sees](#what-the-model-sees).
- In cohort mode the model picks the hero's product from the cohort list there.
- In all modes, anything out of stock, disliked or being looked at right now
  will be left out. This is also true of anything bought or in the basket,
  except as part of a bundle. A product whose every purchase you marked
  `buyAgain: true` can show again, so if you use the flag, describe your rule
  for when something is due.
- A bundle will be picked by what's in the basket, then what they viewed, then
  the category being browsed.

**Accessibility.** Each of the cards is a single link with a readable name.
Headings will only render if they have text. You will have to check contrast,
focus styles and layout yourself, because these come from your stylesheet.

## Licence

[MIT](./LICENSE)
