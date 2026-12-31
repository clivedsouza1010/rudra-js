# @rudra-js/core

This package is part of [rudra-js](https://rudrajs.com), an open-source
TypeScript library (MIT) that you install from npm. The library lets a language model
design one product-recommendation block for a page in your shop. The model will
pick the layout and write the words. Once rudra-js has checked the model's reply
against your products, React renders the block with your own titles and prices.
rudra-js is not a hosted platform, a visual or low-code app builder, or a
workspace to sign up for.

You give this package one page view:

- who the shopper is and what they've been doing
- the page they're on
- the products you're happy to show

You get back a spec. It's just data to describe the block. Your model can write
it, or core can build one itself without a model. Core will also build one if
the model fails. Either way, core checks that spec against those products.

There's no React in this package. Turning the spec into markup is the job of
`@rudra-js/react`.

You can find more in the guides and API reference on
[rudrajs.com](https://rudrajs.com).

## Install

```sh
npm install @rudra-js/core@latest @rudra-js/attested@latest
```

You can run it in a new app or in an app that's already on rudra-js. It's also
how to upgrade.

If your app also has `@rudra-js/react`, `@rudra-js/anthropic` or `@rudra-js/openai`, add them to the
command too, with `@latest`. Each of these packages asks for a core at least as
new as its own minor release (`^1.2.0` for 1.2.x, or higher when a patch needs a
fix from core). So naming all of them keeps them on the same release.
With the usual `^1` range, npm will move core up when a newer react, anthropic or openai
needs it. If core is pinned to an exact version in your `package.json`, that
will fail with `ERESOLVE` instead.

For an app with `@rudra-js/a2ui`, use the install line in the README of that
package instead. That line names the A2UI packages as well, at the exact versions to
use.

Keep `@latest` on all of the names. Given a bare name, npm will pick the newest
release inside the range that's already in your `package.json`. So a `^1` range
never crosses a major. To move to a new major you need `@latest`. If a package
gets left on the old major, the install can finish with just a warning. Then the
next `npm install` or `npm ci` will fail with `ERESOLVE`.

There's no need to install `zod` yourself, since it's a dependency of this package.
The public API of this package _is_ zod schemas. If your zod 4 fits this
package's `zod` range, your app will share a single copy of zod with this
package. If your zod is below that range, your app will get a second copy.

An app on zod 3 will get its own copy next to ours. The two copies don't mix.
Build on the exported schemas with their own methods (`productSchema.array()`)
instead of the methods of your zod (`z.array(productSchema)`). Read
`error.issues` instead of checking `instanceof ZodError`.

`@rudra-js/anthropic` and `@rudra-js/openai` write the schema sent to the model with their
own zod. That means the schema's wording will shift a little from one zod release to the
next. Before zod 4.5, a nullable field will be written as `anyOf` instead of a
type array. Both of these mean the same thing.

`@rudra-js/attested` is a peer dependency. That's to make sure your app has
exactly one copy of its phrase list. None of its types are in the public API of
this package. You never have to import it. If your app pins a version of its
own, npm will stop with an `ERESOLVE` that you can see and fix. Pin nothing and
npm will install a single copy at the top of the tree. All of the `@rudra-js`
packages are published to npm by a single tag at the same version. That's why
these ranges will always move together.

In browser code, import values from `@rudra-js/core/schemas` instead of
`@rudra-js/core`. The schemas entry has `productSchema`, `bundleSchema`,
`renderContextSchema`, `FIELD_LIMITS`, `parseComponentSpec`, and the defaults a
block uses for product links, prices and stock. The main entry loads
`node:crypto` to hash cache keys, so keep that one on the server. Types are the
exception. `import type { Product } from '@rudra-js/core'` will be removed at
build time, so it's fine to use in browser code. Keep the `type` before the
braces: with `verbatimModuleSyntax`, `import { type Product }` stays in the
build as an import of the main entry.

## Running without a model

`createComponentGenerator` takes a `provider`. If you leave it out or pass
`null`, no model is called and nothing is billed:

```ts
const generator = createComponentGenerator({ provider: null });
const spec = await generator.generate(input);
```

Running with no model is a supported setting. It's the baseline the benchmark
compares the models against. It's also the right setting to use until you've
picked a provider. `generate` returns a promise either way, to let your code
keep its shape when you add one.

With no model, core builds the spec itself. This README calls that spec the
fallback. It has exactly one **grid** block, with a headline taken from a fixed
set of four: "You might also like", "Goes with your cart", "Picked for you" and,
when every product shown is a due purchase, "Buy it again". It will have no
blocks at all if there's nothing left to show. That happens when no candidate is
in stock. It also happens when all of the candidates have been ruled out for
this shopper.

The rest of the block kinds (hero, carousel, banner, copy, bundle) will only
ever come from a model. If you're wiring up bundles and none of them show up,
this is the reason. It isn't your catalog.

You can also render a spec you wrote yourself, still with no model, by passing
`createFixedSpecProvider(spec)` as the provider. It will answer all requests
with that spec. Your spec goes through the checks for a model's spec too,
so it will need a headline that passes the
[claim check](#what-the-host-must-supply) and at least one product on show.
Otherwise you'll get the fallback.

## Options

All the options of `createComponentGenerator` and what you get if you leave them
out.

| Option                  | What it does                                                                                                                                      | Default                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `provider`              | The model adapter. `null` runs without a model and bills nothing.                                                                                 | `null`                    |
| `cache`                 | Where generated specs live between requests. Pass `createNullSpecCache()` to keep none.                                                           | `createMemorySpecCache()` |
| `generation`            | `'cohort'` shares one spec between shoppers who look alike. `'per-shopper'` generates for each shopper.                                           | `'cohort'`                |
| `rank`                  | `'signals'` orders products by the shopper's signals. `'given'` keeps the order you sent. In both, a due variant takes its group's place.         | `'signals'`               |
| `modelTimeoutMs`        | How long the model gets before core aborts the call. With `waitForModel: false` it's `30000`.                                                     | `1500`                    |
| `cacheTimeoutMs`        | How long a cache read gets. Then a waiting page asks the model. With `waitForModel: false`, none does.                                            | `50`                      |
| `waitForModel`          | `false` keeps the model out of the page request. See [below](#keeping-the-model-off-the-page).                                                    | `true`                    |
| `waitUntil`             | Gets the cache write left running when the page is sent, and with `waitForModel: false` the model call.                                           | none                      |
| `onEvent`               | Called once per `generate`, and once per call behind a page. If your function throws, core ignores it.                                            | none                      |
| `bannedPhrases`         | Phrases you don't want. They're added to the ban in the system prompt, and copy that uses one is dropped. A non-empty list moves your cache keys. | none                      |
| `allowedPhrases`        | Single-line phrases your shop stands behind. `@rudra-js/attested`, core's claim patterns and the digit check all let them through.                | none                      |
| `hasNumeralInstruction` | `true` tells the model to use only the digits in your categories and tags, and no product counts in headlines. Moves your cache keys.             | `false`                   |
| `now`                   | The clock for `generatedAt`, `latencyMs` and `GenerationEvent.elapsedMs`, in epoch milliseconds.                                                  | `Date.now`                |

Japanese, Chinese, Thai and Korean often have no space after a word, so an
allowed phrase there also matches the start of a longer word. With
`allowedPhrases: ['2年保証']` (a 2-year warranty), `2年保証金` (a deposit) gets
through too. Add `'保証金'` to `bannedPhrases` to drop it.

When you create the generator, it checks the timeouts, `generation` and
`rank`. It throws a `RangeError` naming the option if a timeout isn't a
finite number from 0 to 2147483647. It throws one too if `generation` or
`rank` isn't one of the values in the table.

## `tracking-input`

This is the boundary between your app and rudra-js. Your tracking pipeline stays
yours: you just pass in a single JSON object for each render. rudra-js collects
nothing, stores nothing and aggregates nothing.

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

`parseTrackingInput` throws a `ZodError`. If you'd rather not catch one, you can use
`safeParseTrackingInput` to get a `TrackingInputResult` back instead. Then you
can read `result.error.issues` without having to import zod yourself.

### Cold start is not an error

A payload with no `signals` block is a first-time visitor. All of its signal
lists will default to `[]`. There's no need to write a special case for it.

### What the host must supply

You have to send `user.id`, `context.surface` and at least one entry in
`candidates`. All of the SKUs must be unique.

`candidates` decides which products can reach the page. Core looks up every SKU
the model writes in that list. If a SKU isn't in there, it will be dropped
before anything renders.

If you send the colours or sizes of a product as separate candidates, give them
the same `itemGroupId`. There's more on this in
[Colour and size variants](#colour-and-size-variants).

A product the shopper already bought, such as a refill that's due, can be shown
again if you mark all of its purchases `buyAgain: true`. Keep sending the rest
of their orders as well. An order you leave out won't hide its product any
more, and past orders also feed category interest.
[Buy it again](#buy-it-again) has more on this.

Send `likes`, `dislikes`, `lastPurchased` and `cart` newest first. When core
picks the most recent SKUs from each list, it will sort them by `at`, newest
first. Entries with no `at` count as `at: 0`, so they sort after every
real timestamp, and they keep the order you sent them in. Category interest doesn't
look at `at`, though. Core adds each list up in the order you sent it. So that
order still decides which of two equally strong categories comes first. Since
`recentSearches` has no `at`, core keeps the entries at the front of the list.
If you send it oldest first, core will keep your oldest searches.

`bundles` is optional: these are the sets you sell together. A set has your own
price for it and the currency of that price. It can also have a name of your
own in its `label`. All of the products in a set have to be candidates too.
Bundle ids have to be unique. A set can't name a product twice.

One of the checks works differently for sets, because a set is placed whole. A set
may hold something the shopper already bought or has in the basket, even though
a grid or a carousel would drop that product. But the whole set will be blocked
if any member is:

- disliked by the shopper
- out of stock
- already on the page
- the product being looked at right now

The last rule has a cost. A "frequently bought together, including this item"
set will name the product of the page it sits on. That gets it refused on
exactly the page you wrote it for. To get around this, you can leave that
item out and sell its companions as the set. The rejection goes away, but the
other checks will still apply.

If a bundle block is all the model asked for, refusing the set will leave
nothing to render. Then the fallback takes over.

The model _never_ picks a set and is never told a price. All it can do is ask
for a bundle block and write the words around it. It's core that picks which set
to use as the page is served, based on the shopper's basket, the products they've
looked at or what they're browsing right now.

The prompt tells the model to write about the offer instead of the products in
it, and never to say the set saves money, or by how much. A `label`,
if you pass one, will render ahead of the model's words.

Core reads all of the words the model writes, to look for claims:

- the headline and the subheadline
- a hero
- a banner
- a block title
- the copy block
- the reason under a product
- the words around the set

Text you supplied is never read this way. A product title, a category and a
bundle `label` are all your words.

Core drops any text with a claim it can't check. This README
calls that the claim check. It has four passes:

1. First, core looks for money, a customer score, a delivery date and a count of
   what's left.
2. Second, it asks whether all of the numerals in the sentence are ones you
   supplied.
3. Third, it uses the phrase list of `@rudra-js/attested` to catch claims with
   no number in them to check, like "top pick" and "customer favourite".
4. Fourth, it looks for lines about what the shopper did, like "because you
   viewed trail shoes". It keeps one only if there's a signal of that kind.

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

The fourth pass checks a line about the cart, a purchase or a search against
this shopper's cart, their purchases and the page's `searchQuery` (or, in
per-shopper mode, their recent searches). That keeps "Goes with what's in your
cart" on a cart page for a shopper who has something in it. A line about what they liked or viewed needs more: the model must have been
told about a like or a view. In cohort mode it never is, so core drops any such
line it finds. If you want headings like "Because you viewed trail shoes", use
per-shopper mode. Your own `interactions` never back a line, because core can't
tell what they mean.

In all passes but the second, core uses word lists. Word lists can miss a
claim. They aren't a guarantee in the way that checking a price against your
catalog is. For the second pass, the proof is narrower than it sounds: all of
the digits were yours. To this pass, a number written as a word isn't a number.
It can't see "four and a half stars" as a rating. It also can't read some
numerals, like a ½ or the K in "10K". Those will be dropped, not let through.

By default, none of this is told to the model. In the prompt there's a ban on
prices, ratings, discounts, delivery dates and stock levels, but nothing about
digits. The model has no way to tell `3-season` (a tag you sent and fine to use)
from `2 litres` (which isn't). However much good text the check drops on your
catalog, nothing in that prompt can bring it down. You can pass
`hasNumeralInstruction: true` to tell the model to use only the digits in your
categories and tags, and to keep product counts out of headlines.

Some fields can't be null, like a headline or the text of a banner. If the check
drops text from one of these, it will empty the field instead. Banner and copy
blocks will then be dropped. For a hero, this will only happen if it has no
product either. An empty page headline makes the whole generation unusable.

That's the costly case. For example, the model might write
"Our 3 favourites for wet weather" when no candidate carries a 3. This headline
will be emptied. That makes the generation unusable and the fallback will
render. You will have paid for a model call just to throw it away. If any
candidate is in stock, a reply like this won't be cached. Core will also wait 10
seconds to ask the model again for that key. Until then, more views will just
get the fallback right away. If you use `createNullSpecCache()`, it won't wait.
When nothing is in stock, the reply will be cached as usual, because a restock
will change the candidate list and move the cache key.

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

`context.locale` has to be a single language tag, such as `en-US`. A list or an
`Accept-Language` header can't be used.

### Cohorts

By default, shoppers who look alike will share a single generated spec, with
each shopper's products filled in per request. A group of look-alike
shoppers is called a cohort. A cohort is set by:

- the shopper's segment
- the surface and the slot
- the locale
- the item count
- whether they have any history
- the category being browsed
- the category they lean towards

Just two of these come from the shopper's data: whether they have any history,
and the category they lean towards. Who they are, what they searched for and the
products they liked or viewed are all left out. That lets many page
views reuse a single model call.

The candidate list is part of the cohort too, since the model is shown those
products and writes about them. In most shops the candidates will come from the
page and be shared by all of the people looking at it. Picking candidates per
shopper will give you smaller cohorts, because then each prompt really is
personal.

The cache key is a hash of the exact prompt sent to the model. So the key sees the
candidates the way the model does: the first 60 in stock, in the order you sent
them, with the title, category, rating and tags of each. Two requests with the
same products in a different order will get a spec each. A product that sells
out or comes back moves the key as well, so the next request asks the
model again. If your ranking is personal and you order your candidates per
shopper, each order will make a cohort of its own. Send them in the same order
to everyone who should share a spec.

Prices, titles and stock will always be read from your catalog at render time,
to make sure a stale value never shows up in those fields. A price or an image
never reaches the model, so changing one of them keeps the spec you have.

#### Lists that share a spec

Order isn't the only thing that splits a cohort. Two requests will get a key each
if they differ in the part of the list the model sees, the first 60 in stock.
Here are the usual causes:

- **Leaving out the product on the page.** "The rest of this category" will be a
  different list on each product page. Keep the product in the list, and send
  its SKU as `context.currentSku`. Core will never show it, and cohort prompts also
  leave that field out. So all of the product pages in a category can share a
  list and a spec. If the model picked that product as its hero, the product's
  own page will show the hero's headline and text without it. When nothing else
  on the page shows a product, that page gets the fallback instead, with
  `degradedReason: 'unusable-on-serve'`. If a product comes in colours or sizes,
  by default core leaves out only that SKU. Its other colours can show up on its
  page. To hide those too, you can send `context.currentItemGroupId`. You don't
  have to take them out of `candidates`. Cohort prompts also leave out that
  field. This means the pages of a category can still share a list and a
  spec.
- **Taking the shopper out of shared data.** Co-view counts that skip the
  shopper's own views will make a different list for each shopper. Count them
  from everyone instead.
- **A list built for one product,** such as "nearest in price", will give each
  product page a key of its own. That's fine, though these are the lists that gain
  the most from a longer [`ttlMs`](#how-long-to-keep-entries).

#### Who can create a cohort

All of the cohort fields above come from you. Any distinct value will make a
cohort of its own. That will cost you a fresh model call and a slot in the
cache. A visitor who can choose any of these values can choose how many calls
you pay for. These are the three that go wrong:

- a `locale` copied straight out of `Accept-Language`
- a `currentCategory` read off a URL slug
- a `segment` built from a query parameter

There's room for 10,000 entries in the built-in cache. Once it's full, made-up
values will push out the cohorts your real shoppers were being served from.

You need to draw those fields from sets you control:

- your own locale list
- your own category ids
- your own segment labels

The shopper's searches and signal lists are left out of a cohort prompt. Those
three fields go in as written, though. If a visitor can set one of them,
whatever they send will reach your provider. The other cost is the bill, plus a
model round trip on a page that was being served from cache.

You can pass `generation: 'per-shopper'` to generate for each shopper instead.
Then the model will pick the products too. Most shoppers will cost a call of
their own. Two of them share an entry only when their prompts match exactly, as
two first-time visitors on the same page can.

```ts
createComponentGenerator({ provider, generation: 'per-shopper' });
```

#### What you put in `segment`

`segment` goes to the model in both modes, exactly as you wrote it. Any string
of up to 128 characters will pass the schema. Stick to plain merchandising
labels like `lapsed`, `high-value`, `trial` or `wholesale`. Keep out anything
that says something protected about a person:

- health
- race
- ethnic origin
- religion or belief
- sex life or sexual orientation
- politics
- union membership
- biometric or genetic data

In per-shopper mode, the same goes for `recentSearches`, `context.searchQuery`
and `interaction.type`. Those three are shopper text, and they'll be sent
as written. What a shopper types belongs to them, but the label you give a shopper is up
to you.

### Limits

Free-text fields and arrays all have a cap, because your strings will end up
inside a model prompt and you pay for a model per token. The caps are exported
as `FIELD_LIMITS`. Validate against those numbers instead of finding them out
from a rejection.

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
Half of a UTF-16 surrogate pair on its own will be refused, because the default product
link runs the SKU through `encodeURIComponent`, and that function throws on one.

Each cap bounds one field at a time. Put together, the caps aren't a budget for
the whole prompt. Core doesn't count tokens either. The digest (a short summary
of the shopper and the page) will trim signals instead of throwing. The prompt
is also limited to 60 in-stock candidates. Even so, with long titles and tag
lists those 60 products can be too much for a small model.

### Unknown fields are rejected

Any object with a fixed shape is a `strictObject`. Misspell `recentSearches`
and you'll get an error instead of a shopper who looks like a first-time
visitor with no sign of why. `interaction.meta` is the only open shape. It will
take any key except the ones that would change a prototype instead of the
object.

## Bringing your own ranking

By default, in cohort mode and in the fallback, core will order the products for
you by scoring the candidates against the shopper's signals. You may already
have a recommender you trust:

- bought-together data
- an engine trained on your orders
- a merchandiser's hand-picked row

You can pass `rank: 'given'` to keep the order you sent for grids and carousels, in
cohort mode and in the fallback. There's just one change to it: a due purchase
(see [Buy it again](#buy-it-again)) will take the place of the first variant in
its `itemGroupId` group that this shopper can be shown. The model still picks
the hero's product. In per-shopper mode it picks the order as well.

```ts
const generator = createComponentGenerator({ provider, rank: 'given' });
```

In cohort mode, a recommender that orders the candidates per shopper will give
each order a cohort of its own. Each of those cohorts costs its own model call (see
[Cohorts](#cohorts)). You can keep that bill down in three ways:

- Send the same candidates in the same order to all shoppers on all the pages
  that should share an answer. Let core drop what a shopper can't be shown. See
  [Lists that share a spec](#lists-that-share-a-spec).
- Put what's personal in the `reason` of each product (below). Reasons are never
  shown to the model, so a reason that differs per shopper doesn't split a
  cohort.
- With `provider: null` no model gets called, so an order per shopper costs
  nothing.

The other checks stay on either way. Core will still drop anything the shopper
shouldn't be shown:

- out of stock
- already bought, unless you marked it due (see [Buy it again](#buy-it-again))
- in the basket
- disliked
- being looked at right now

These checks run on the payload you sent instead of a trimmed copy, so a shopper
with a long order history is covered too. Each product still has a
basis, a code like `most_viewed` to say why it's shown. Core checks the basis against
the shopper's real signals. All of the model's text will still be read by the
claim check.

There are six bases, but two of them prove less than their names suggest:

- `most_viewed` is checked against the SKUs they viewed.
- `similar_to_current` is checked against the category being browsed.
- `liked_category` is checked against the categories of products they've bought,
  liked, carted or viewed. Just standing on a category page doesn't count.
- `popular` claims nothing, whatever the name says. Since core has no data on other
  shoppers, its default line just names the category: "From Trail Running". The
  only exception is a purchase you marked due, where core's line will be "You
  bought this before".
- `complements_cart` checks only that the basket isn't empty.
- `complements_purchase` checks only that the order history holds some product
  other than this one.

The two `complements_` bases are the weak ones, because nothing here can know
that a product goes with another. When a basis fails, the sentence and the
badge stating it will be dropped as well.

A candidate can also carry a `reason` (the phrase shown under the product). You
can use it if your ranking knows something the signals don't:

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

A reason you supply is in your own words, like the title. It will render as written
and skip the claim check. That's only true where this request actually used it
(the default `cohort` mode). In `per-shopper` mode the model writes the reasons
itself. All of them will be read by the claim check, even if a reason reads just
like yours.

You don't have to supply a reason. Core will state the basis for you from the
shopper's signals, with lines like "More in Backpacks" or
"Goes with what is in your cart". Those are core's words and not the model's. In `cohort` mode they
skip the claim check too.

### Letting older activity count for less

With either `rank`, you can change how much a signal counts. Entries in `likes`,
`dislikes`, `lastPurchased`, `cart` and `mostViewed` can take an optional
`weight` from 0 to 1. It defaults to 1. Core adds up the signals into the
shopper's interest in each category. `weight` scales how much an entry counts
toward that. An entry will only count toward a category if it has a `category`
or if its SKU is one of the candidates. Since past orders mostly aren't candidates,
send their category too, spelled the way your candidates spell it. A
`category` on an entry wins over the candidate's. To let older activity fade,
lower the weight with age:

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

Here a purchase will count half as much after 30 days. A SKU that's in
`mostViewed` more than once gets its views added up, counted at the highest
weight and credited to the first `category` given. So send one entry per SKU.

Under the default `rank: 'signals'`, category interest is fed into core's
ranking. Under either `rank`, it also decides which category the fallback names,
if any. It decides the reason core writes under a product too. A
`liked_category` basis can only name a category among the shopper's six
strongest. In cohort mode the strongest category is part of the prompt, which means a change
in `weight` can move a shopper to another cohort. In per-shopper mode the
model is shown the categories in order.

That's all `weight` does. Whatever its weight, a product will still be left out if the
shopper disliked it, has it in the basket or bought it (unless you marked it
`buyAgain: true`). A `most_viewed` basis counts views and not weight. Apart from
the `mostViewed` merge above, an entry with a weight of 0 adds nothing to
category interest, though it can still decide which of two equally strong
categories comes first.

### Buy it again

Outside a set, core will never show a product the shopper already bought. That's
right for a tent. It isn't for running gels, coffee or contact lenses. To show a
purchase again, mark all of its entries `buyAgain: true`. In the example below,
`orders` is the shopper's order history, newest first. `reorderGapMs` maps a SKU
to how long it usually lasts, such as the median gap between repeat orders of
it. `optedOutOfBuyAgain` is true for a shopper who has turned this off.

`lastPurchased` takes no more than 500 entries. If a product has no purchase left
in the payload, it won't be hidden, and a due one will lose its "You bought this
before" line. So trim for each `generate` call: keep the newest order of each
product in that call's `candidates`, then fill the rest newest first. A call
has at most 200 candidates, so they always fit:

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

It's up to you to decide when something is due. Core doesn't read a clock. It
doesn't use `at`, `quantity` or `price` for this either. A purchase that has
`buyAgain: false`, or no flag at all, will stay hidden as before. If the shopper
bought a SKU more than once, the flag has to be on all of its entries. In the
example above, that's why the newest order decides. A thumbs-down, the basket,
being out of stock and being the product looked at right now all still win over
the flag.

Where core picks the products (cohort grids and carousels, and the fallback), it
puts "You bought this before" under a due product, with the basis
`popular`, unless you gave it a `reason`. When all of the products in the
fallback are due purchases, its headline will be "Buy it again".

There are two ways to use it:

- **The product is already in everyone's candidates.** Set the flag. Core can
  then place it in grids and carousels in cohort mode and in the fallback. A
  cohort hero that names it will keep it. With `rank: 'signals'` a due product
  will often rank near the top, because its category and tags match what the
  shopper bought. Due products aren't capped, so several of them can fill a row under a
  headline the model wrote for the whole cohort. Use a row of its own to keep
  them apart.
- **A row of its own.** Give the row a generator with `provider: null` and
  `rank: 'given'`. Pass the shopper's due products to it as candidates, with the
  shopper's signals trimmed against those candidates as above. No model gets
  called and nothing is cached. If nothing is due, skip the row, since `generate`
  throws on an empty candidates list. Set the flag only in this row's payload.
  Send those purchases to the other slots without it, to keep the product hidden
  there outside a set.

```ts
const buyAgainRow = createComponentGenerator({ provider: null, rank: 'given' });
```

Don't add a shopper's due products to the candidates of a slot that calls a
model. Candidates go into both the prompt and the cache key, so every shopper would
end up a cohort of one, with a model call of their own.

In per-shopper mode the flag barely helps. The model gets shown the eight
products the shopper bought most recently and is told not to suggest them.
Nothing tells it what's due. So it will never pick a product because it's due.
If it does name a due product, core keeps it, unless a variant of it was placed
first.

Think about who else can see the screen. "You bought this before" will tell
anyone looking what the shopper bought. Someone who bought a gift may not want
it offered back. Leave the flag off for a shopper who opted out. Leave it off as
well on all orders of a product you know they once bought as a gift. And for a
shopper who opted out, don't render a row of their due products at all.

### Colour and size variants

Core treats each SKU as a separate product, so three colours of a shoe can
take up three slots in a row. Give the variants of a product the same
`itemGroupId`, such as Google Merchant's `item_group_id` or a product id of your
own. Core will then show at most one product from each group across a spec's
blocks:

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

- With `rank: 'signals'`, the best-scored one, which means a colour the shopper keeps coming
  back to will win.
- With `rank: 'given'`, the first one you sent that this shopper can be shown.
  The rest of the products keep your order.
- In cohort mode, grids and carousels skip variants of the hero's product and of
  the products in the set too.
- In per-shopper mode the model picks. Core will drop a second variant the way
  it drops a repeated SKU, without refilling the slot, so the block just gets
  shorter. A hero will lose its product link if a variant of it was already
  placed.
- A set will be skipped if it holds a variant of a product that's already
  placed. Products inside a set can be variants of each other.
- Where core picks the products (cohort grids and carousels, and the fallback),
  a purchase you marked `buyAgain: true` takes its group's place in either
  `rank`, which means a sibling the shopper never bought can't push it out. If two in a
  group are due, the first in the order wins. A cohort hero or set that already
  shows a sibling will keep it, and the due one gets left out. In per-shopper
  mode it's still the first variant the model placed that wins.

Exclusions still go by SKU, so the white pair can still be shown to a shopper
who bought the black one. Candidates with no `itemGroupId` are never grouped.
`itemGroupId` is never seen by the model, so it won't change cohorts or cache keys. A `generate`
call is checked on its own, so two slots on one page can each show a variant of
the same product.

Two cases are yours to handle:

- **Variants of the product being looked at.** By default `context.currentSku`
  hides only that SKU. Another colour of the product can still show up (at most
  one per `itemGroupId`). A set with one in it can also be shown. If you want to
  hide all of the colours and sizes of that group in picks, heroes and bundles,
  send `context.currentItemGroupId`. It will work even if the viewed SKU isn't
  in `candidates`. You won't need a list per page to do this.
- **An "also viewed" row.** A co-view list is already an order. Under the
  default `rank: 'signals'`, core will re-sort it by its own score, and since the category
  being browsed also counts toward category interest, products from that
  category climb to the top. Give that slot a generator of its own with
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
- a candidate's `itemGroupId` and `context.currentItemGroupId`
- `buyAgain` on a purchase. In per-shopper mode a due product is listed with the
  purchased SKUs only if it's among the eight bought most recently

The candidate list will be trimmed before it's sent. Out-of-stock products will
be dropped and no more than 60 products will go, in the order you supplied.

Since the cache key hashes the prompt itself, nothing the model is shown can be
left out of it. `spec-cache.test.ts` walks all of the fields of the digest to
check that each of them either reaches the cohort prompt or is removed from it.
If a new field is added to the digest, the typecheck there will fail until
someone gives it a test value. The walk will then fail if the field reaches the
cohort prompt without being listed as part of the cohort.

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

The hero is the exception, though. It keeps the product the model named,
because its headline and body were written about that product. If this product
can't be placed, core will drop the link and keep the words. It can't be placed
if:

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

You can pass any object of that shape to
`createComponentGenerator({ provider })`. It might be a hosted API, a model you
run yourself, a deployment inside your tenancy or a recorded fixture.
`@rudra-js/core` depends on no vendor SDK. `@rudra-js/anthropic` and
`@rudra-js/openai` are just two adapters, and you don't have to use either.

An adapter takes its API key as an option. You can then choose where the key
comes from. `ANTHROPIC_API_KEY` is just the name the demo uses. No
package here reads the environment.

## The cache

By default `cache` is an in-process store. `createMemorySpecCache()` keeps an
entry for `ttlMs`. This defaults to 60,000 milliseconds (one minute). This store
will hold up to `maxEntries`, which defaults to 10,000. Once it's full, the
entry read longest ago will be the first to go.

An entry holds the generated spec as it came back from the model, before any
checks were run. It also holds `generatedAt`, the epoch milliseconds of when the
model produced the spec. There's no payload or prompt in it.

In cohort mode an entry has no shopper id in it and is shared by all of the
shoppers in the cohort. The exception is when the segment or candidates were
picked or ordered for a single shopper. In per-shopper mode the model
wrote the entry from that shopper's signals, and its text can repeat some of them (a
search term, for instance). That entry is personal data until it's
gone.

Expiry is checked when an entry is read. If a write finds the cache full
(`maxEntries`), expired entries will be removed first, ahead of any live one.
You can also pass `sweepIntervalMs` to `createMemorySpecCache` to clear them in
the background. This uses an unreferenced timer that will stop once the cache
is empty.

The cache interface is two methods and an optional third:

```ts
export interface SpecCache {
  get(key: string): Promise<CachedSpec | undefined>;
  set(key: string, cached: CachedSpec): Promise<void>;
  delete?(key: string): Promise<void>;
}
```

You can pass a store of your own as well (Redis, Memcached or whatever you
already run). It will keep entries on its own terms. It's up to you to declare
to your users what that store holds and for how long, since this package
doesn't set that. To store nothing at all, you can pass `createNullSpecCache()`.

A store shared by all of your servers will hand each of them the answers the
others stored. It won't hand over the model calls that are still running. A
running call is only shared by pages that use the same generator, so create the
generator once per process. Until an answer is in your store,
any process that misses a key will start a call of its own. So a fill, including
the one after an entry expires, will cost about one call per process. A read
that lags the write, or a write taking over 5 seconds, can add one more. Count
serverless instances as processes.

Cache keys can change in a minor release. So can which requests share an entry,
and the wording of the prompt. The CHANGELOG will say when. After a change like that,
expect one miss per key, and re-run your
[warm-up job](#building-specs-ahead-of-time) if you have one. An entry that
core can't parse counts as a miss and will be overwritten. That way an old
entry never breaks a page. The list of what the model sees in each mode is
covered by semver. A minor can drop a field from it. Sending a new field, or
moving a per-shopper field into cohort prompts, will take a major. See
[VERSIONING.md](https://github.com/clivedsouza1010/rudra-js/blob/main/VERSIONING.md).

### How long to keep entries

An entry will only save a model call if the same key comes back before `ttlMs`
runs out. With the default of a minute, a key asked for less than once a minute
pays for a call every time.

In cohort mode, if segments and candidate lists are the same for all shoppers
and in the same order, you can keep entries for much longer:

```ts
const generator = createComponentGenerator({
  provider,
  cache: createMemorySpecCache({ ttlMs: 60 * 60_000 }),
});
```

A longer `ttlMs` won't serve copy that was written about an older list. Since
the key is the whole prompt, a new title, category, rating or tag on any of the
first 60 in stock will be a new key and a new call. So will a product moving
into or out of those 60.

It also means more entries in the store. To size `maxEntries`, count the
distinct `key` values in your `onEvent` log over one `ttlMs`, and keep it above
that number. Otherwise a full store will push entries out before they expire.

Keep `ttlMs` short when the entries are about a single shopper: in per-shopper
mode, or if a segment or candidate list was picked or ordered for one shopper.
Until they're gone, those entries are personal data. See [Running it in a regulated
shop](#running-it-in-a-regulated-shop).

### When a generation is wrong

- If you pass `provider: null`, nothing new will be generated and all pages will
  render the fallback.
- If you shorten `ttlMs`, a bad entry will end sooner.
- If your store has `delete`, you can drop an entry by the `key` on its
  `GenerationEvent`. The next request will then generate again.

`createMemorySpecCache` writes an entry before `onEvent` runs. With a store like
Redis and the default `waitForModel: true`, core may still be writing the entry
at the moment you delete it. Pages on the same generator will then keep getting
the old answer until the write finishes, for up to 5 seconds. If the write
reaches your store after your delete, it will put the old answer back for as
long as your store keeps it. This can happen even after 5 seconds, because core
can't cancel a write. To check, note the `generatedAt` of the bad answer. It's
on both the spec `generate` returned and the stored entry. Wait for the longest
time a write to your store can take, such as your client's timeout, and then
read the entry again. A read before then proves nothing. If it has the same
`generatedAt`, the old answer is back, so delete it again.

Core can't drop all of a shopper's entries for you, because nothing maps a
shopper to their keys. Per-shopper entries will end when they expire or get
pushed out by newer ones. You can also delete an entry by a `key` you kept.

## Keeping the model off the page

By default, a page that misses the cache will wait for the model, for up to
`modelTimeoutMs`. Pass `waitForModel: false` and no page will wait:

- On a hit, the page gets the cached spec, just as before.
- On a miss, the page gets the fallback straight away, and core asks the model
  behind it. The answer goes into the cache, so the next shopper in that cohort
  will get it.
- Pages on the same generator that miss while that call is running will share
  it instead of starting one each. Separate processes will start their own.

```ts
import { after } from 'next/server';

const generator = createComponentGenerator({
  provider,
  cache: sharedStore,
  waitForModel: false,
  waitUntil: after,
});
```

`waitUntil` is given the call that's still running when the page is sent.
Serverless hosts will stop work once the response is out, unless you hand it
over. In Next.js, pass `after`. On other Vercel functions, pass `waitUntil` from
`@vercel/functions`. A long-running Node server won't need it.

A few things work differently in this mode:

- `modelTimeoutMs` defaults to 30,000 here. The 1,500 default is a budget for
  pages that wait. A call cut off at 1.5 seconds never makes it to the
  cache.
- Use a store that all of your servers share. The built-in store lives inside a
  single process, so serverless instances would each fill a copy of their own.
- If the store can't be read (it throws, or takes longer than
  `cacheTimeoutMs`), the page will get the fallback and no call will start. A
  store that can't be read can't hand the answer to the next page either. If
  your store is only slow, raise `cacheTimeoutMs`.
- Pages that got the fallback this way say `degradedReason: 'not-cached'`.
- `generation: 'per-shopper'` throws. Since a per-shopper prompt changes with
  almost every view, almost no call would reach a page.
- `createNullSpecCache()` throws too. Pages only get the answer from the cache,
  so a store that keeps nothing means no call would ever reach one.

### Building specs ahead of time

To have specs ready before the first shopper arrives, run a job that fills the
same store. The job uses an ordinary generator (one that waits) with a longer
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

`generate` will return without waiting for the store to save the answer. That's
why the job keeps hold of its writes and waits for all of them to finish before
it ends. Otherwise a host that stops the job as soon as it returns can lose the
last few. `waitUntil` gets the writes too, but core stops waiting on a write
after 5 seconds. So the job holds on to the store's own promise instead.

An input with no signals will fill that page's cohort of shoppers who have
no history. Shoppers with history fall into a cohort by the category they lean
towards. Those cohorts fill in on their first view. A cohort already in the
store comes back as a cache hit, so rerunning the job only pays for what changed.
That's what the longer `cacheTimeoutMs` is for: a read that runs out of time
counts as a miss, and the cohort gets paid for again.

Every input has to match what the page sends: the same surface, slot, locale, item
count, segment and category, and the same candidates in the same order. The job
also has to use the provider and model your pages use, on the same version of
`@rudra-js/core`. Both of these are part of the key, so a job on another model
fills entries that no page reads. A product that sells out or comes back
will move the key, as [Cohorts](#cohorts) explains. Run the job again after
stock changes, or let pages fill the new key behind them. Your store also has to
keep entries for longer than the time between runs.

## Watching it in production

The generator never fails a render. A provider that's been down for a week will
only show up as plainer pages. You'll need to watch `onEvent` to find out. Any
call to `generate` that gets past input validation will report exactly one
`GenerationEvent`. If a payload fails `parseTrackingInput`, the call throws
instead and reports nothing.

With `waitForModel: false`, a call that starts behind a page will report one
more event when it ends, with `background: true`. Nothing was rendered for that
event. Its `source` is `'llm'` if the answer went into the cache. If not, it's
`'fallback'`, with a `degradedReason` if the model failed or `cache: 'error'`
if the store refused the answer. A write is given 5 seconds. One that runs out
will show as `cache: 'timeout'`. After a timeout, a provider error or a failed
write, `error` holds what was thrown and the next miss starts a fresh call. The
page's own event has `calledModel: false`.

These are the numbers to keep:

- **Fallback share.** This is the share of events with `source: 'fallback'`.
  Set an alert for when it climbs. `degradedReason` will tell you which way the
  call failed. If the reason is `'provider-error'` or `'timeout'`, `error` has
  the value that was thrown. With `waitForModel: false`, count the page events
  separately from the `background: true` events. A provider that's down will show up
  in the second group.
- **Unusable model replies.** Count events where `calledModel` is `true` and
  `degradedReason` is `'unusable-on-serve'`. With `waitForModel: false`, these
  will all be `background: true` events. In each one the model answered, but its
  reply failed the checks. The cause is usually an unbacked claim or a banned
  phrase in the page headline, or no products that can be placed.
- **Cache hit rate.** `cache: 'hit'` over the events that have a `cache` field.
  Leave out events with `background: true`.
  A store that's down will show as `cache: 'error'` and a slow store as
  `cache: 'timeout'`. So a broken store shows up here, and not only as a
  rising bill.
- **Spend.** This is the sum of `usage` over the events where `calledModel` is
  true. Any requests that joined a generation already in flight will carry the
  `usage` of that generation too. If you sum over all of the events, a call will
  be counted many times. Some of the calls the model answered are turned down
  by the adapter: a stop at the token limit, a refusal, no tool call or JSON, or a
  reply that doesn't fit the schema. Most of these are billed too. They arrive as
  a `'provider-error'`, with the `usage` that `@rudra-js/anthropic` or
  `@rudra-js/openai` put on the error. If you write your own provider, put a
  `usage` on the error you throw and core will copy it. Your bill can still differ
  from this sum. A timeout has no `usage`, and a refusal can report tokens you
  weren't charged for.

`GenerationEvent.violations` is log text. Its wording can change in any
release. Match on `degradedReason`, `source` and `cache` instead of on the
words. `degradedReason` and `cache` can also gain values in a minor, so keep a
default branch for them.

### Joining clicks to the block

rudra-js doesn't record clicks. To see what a block earns, log what it showed
and then join your own click data to that. The spec returned by `generate` will
tell you what core sent to the page:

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

Pass `@rudra-js/react` the products and bundles you passed to `generate`. If
they've changed since, the page can differ from this list. The React package
drops a card or the hero's link when a product is gone, and a bundle when the
bundle or one of its products is gone. For a bundle you've edited, it shows the new members.
On the page, its built-in renderers put the SKU on every card, hero link and
bundle item. They put the slot on the wrapper around the whole block. See the package's
[attributes](https://github.com/clivedsouza1010/rudra-js/blob/main/packages/react/README.md#attributes).
If you replace a renderer, you'll have to add `data-rudra-sku` yourself. Add a
page-view id of your own to both rows as well, so a click joins the view it came
from and not just the slot.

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

`data-rudra-basis` on a card will be a basis code like `most_viewed`. It isn't
your `reason`. Core sets it in cohort mode and in the fallback. In per-shopper
mode it's picked by the model and kept by core only if the signals back it.
Otherwise it becomes `popular`. The line shown under a product is the `reason`
on its item in the spec. Keep `source` with each row. On `fallback` rows the
whole block was built by core. On `llm` and `cache` rows the layout, the
headline and block text, and the hero's product were set by the provider's
spec. That's the model's choice unless the provider is one you wrote, like
`createFixedSpecProvider`. So keep the variant or `spec.provider` with each row
as well. In cohort mode core still fills grids and carousels, in its own order
or in yours with `rank: 'given'`. In that mode the line under each product is core's or
your `reason`. Core picks the bundle in both modes. See [What the model decides, by
mode](#what-the-model-decides-by-mode).

Where core picks the products, a due purchase gets the basis `popular`, just
like a product that core has nothing to say about. In per-shopper mode it will
keep the basis the model gave it, if the signals back it. To count repeat orders
from a block, join its SKUs to the purchases you flagged.

### Comparing two setups

rudra-js doesn't split traffic either. To compare two setups, such as a model
against no model, put each shopper into a variant in your own code and give each
variant a generator of its own:

```ts
const variants = {
  model: createComponentGenerator({ provider, onEvent: (event) => record('model', event) }),
  plain: createComponentGenerator({ provider: null, onEvent: (event) => record('plain', event) }),
};
const spec = await variants[variantFor(input.user.id)].generate(input);
```

A generator reports its own events. As long as the variants don't share cache
entries (see below), the fallback share and spend will come out per variant.
Count spend the way the list above says, over events where `calledModel` is
true. Log the variant alongside what the block showed, and your clicks will split
by variant too. Create the generators once per process, like any generator, so
that pages of a variant will still share a model call.

A generator with `provider: null` never reads or writes the cache. That means it
can share a store with the others. Two variants whose providers have the same
`name` and `model` will share entries on one store, because the key comes from
the prompt and those two fields. For two specs you wrote
(`createFixedSpecProvider` always uses `fixed` and `none`), or for one model run
two ways, like `thinking` on and off, the variants will then show each other's
blocks. Variants that differ only in an option like `rank` still show their own
order, since core fills grids in cohort mode as each page is served. But the
calls of one variant will show up as cache hits for the other. Give each variant
its own store, or its own provider name:

```ts
const layoutB = { ...createFixedSpecProvider(specB), name: 'layout-b' };
```

### When the provider is down

Core never stores a provider error or a timeout, which means that during an outage the next miss
for a key will call the provider again. With the default `waitForModel: true`,
that page may have to wait up to `modelTimeoutMs` before the fallback renders.
To stop calling a provider for a while after it fails, wrap it:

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

Keep `name` and `model` as they are, to keep the cache keys from changing. While
the provider is paused, a page that misses will get the fallback at once. With
`waitForModel: true` its event says `degradedReason: 'provider-error'`. Those
pages each start a call of their own, so most of those events will also say
`calledModel: true` with no `usage`, even though nothing was sent. With
`waitForModel: false` the page event says `'not-cached'`, as on any miss. The
`'provider-error'` is on the `background: true` event instead. Either way,
`error` will be the one your wrapper threw. That's how you can tell a pause from
a real failure.

The wrapper will pause on any error the provider throws, including an answer
that the adapter turned down. A timeout only starts the pause if the provider
stops when `request.signal` aborts, as `@rudra-js/anthropic` and `@rudra-js/openai` do. A spec that
comes back but can't be used doesn't throw, so it won't start a pause. Each process
keeps a pause of its own. With either adapter you can pass a `fetch` of
your own instead, to pause only on the status codes you choose, such as 429 and
5xx. A hung call has no status code. That means a `fetch` like that won't pause
on timeouts.

## Running it in a regulated shop

This isn't legal advice. Which rules apply will depend on where you sell. To
help you answer the questions in a privacy or consumer-law review, this section
describes what the package does.

**What leaves your server.** Nothing, unless you pass a `provider` or a `cache`
that has its store somewhere else. With a provider, cohort mode will send the
page and locale, the category, the segment you set, the shopper's strongest
category, whether they have any history and the candidate products. That has no
shopper id in it, but it can still be personal data. Both the strongest category
and the history flag are taken from the shopper's data. Any segment will go to
the provider exactly as you wrote it. If you pick or order the candidate list
per shopper, it will be about the shopper too. Per-shopper mode will also send
the shopper's signals. You can see these lists under
[What the model sees](#what-the-model-sees). `user.id` is never sent in either
mode. The provider should be your processor, under a contract that says this.
For Anthropic or OpenAI, see the README of `@rudra-js/anthropic` or `@rudra-js/openai`.

**A shopper who objects to profiling.** Leave `signals` and `user.segment` out
of their payload. In per-shopper mode, you also need to leave out
`context.searchQuery` and `user.isReturning`. They will be treated like a
first-time visitor, with a spec built just from the page and the catalog. With
those left out, `generateDeterministic(input)` can be used to get the same kind
of spec without calling the model or the cache. But if you call it with signals,
it will personalise.

**Deleting a shopper's data.** This package keeps nothing about a shopper except
the cache. In cohort mode an entry holds no shopper id and is shared by all of
the shoppers in the cohort. There's usually no single shopper's entry to delete.
The exception is a cohort entry with a segment or candidate list that was picked
or ordered for one shopper. Like all per-shopper entries, it's about that
shopper. Nothing maps a shopper to their entries. That's why you need to keep
`ttlMs` short or pass `createNullSpecCache()`. `onEvent` sends no shopper id.
But in per-shopper mode its `key` is derived from the shopper's history.
`violations` can also name SKUs from a shopper's basket or purchases. Treat logs
of `onEvent` as personal data.

**Caching pages.** In its HTML, a personalised page will say things like "Goes
with your cart", "You looked at this before" and "You bought this before".
Serve those pages with `Cache-Control: private` or `no-store`, to be sure a
shared cache never hands one shopper's page to another.

**Telling shoppers a model wrote the copy.** In the wrapper, `data-rudra-source`
says `llm` or `cache` if a model wrote the copy but `fallback` if it didn't.
That makes it a machine-readable marker for you to build on, for example to show
a note. Whether you must label AI-written copy, and how, will depend on where you
sell. In the EU, Article 50 of the AI Act is the rule to ask about.

**Claims.** All of the copy on your page is your advertising, whoever wrote it.
The claim check catches prices, discounts, stock, ratings, delivery, urgency,
generic environmental claims and made-up lines about what the shopper did. But it's just a list, and rewordings get through.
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
fits the risk, treat all shoppers as under 18. Just using cohort mode won't turn
profiling off. By default `rank: 'signals'` will still order products by the
shopper's signals in cohort mode and in the fallback, even with no provider.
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
- In all modes, a `weight` you set on a signal will change how much it adds to
  category interest. That will move the `rank: 'signals'` order, the category
  the model is told about and the one core names in the fallback.
- If you send `itemGroupId`, no more than one product from each group will be
  shown in a recommendation, in all modes. The products inside a set can be
  variants of each other, though. In cohort mode, a variant shown by the hero or
  the set is the one that stays. Otherwise it's the best-scored one with
  `rank: 'signals'`, the first one you sent that the shopper can be shown with
  `rank: 'given'`, and in per-shopper mode the first one placed by the model.
  Where core picks the products, a purchase you marked `buyAgain: true` will
  take its group's place.
- In per-shopper mode the model picks which candidates to show and in what
  order, from what's under [What the model sees](#what-the-model-sees).
- In cohort mode the model picks the hero's product from the cohort list there.
- In all modes, anything out of stock, disliked or being looked at right now
  will be left out. This is also true of anything bought or in the basket,
  except as part of a bundle. If you marked every purchase of a product
  `buyAgain: true`, the product can show again. So if you use the flag, you'll need to
  describe your rule for when something is due.
- A bundle will be picked by what's in the basket, then what they viewed, then
  the category being browsed.

**Accessibility.** Each of the cards is a single link with a readable name.
Headings will only render if they have text. You will have to check contrast,
focus styles and layout yourself, because these come from your stylesheet.

## Licence

[MIT](./LICENSE)
