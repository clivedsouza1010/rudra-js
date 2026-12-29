# Security policy

## Reporting a vulnerability

**Please don't open a public issue.** Use GitHub's private vulnerability reporting instead: go to
the [Security tab][advisories] and choose _Report a vulnerability_. That will open a private thread
with us. We can also prepare the fix in a private fork before anything is disclosed.

We aim to acknowledge reports within 5 working days. If we confirm one, we will agree a disclosure
date with you and publish a GitHub Security Advisory. In that case you'll also be credited, unless
you'd rather stay anonymous.

[advisories]: https://github.com/clivedsouza1010/rudra-js/security/advisories/new

## Supported versions

Fixes go to the latest 1.x minor. Once 2.0 ships, the last 1.x minor will get security fixes for 6
months. Nothing older is patched. A Node line that is past its upstream end of life can be dropped
in a minor. This will be announced one minor ahead. [VERSIONING.md](VERSIONING.md) spells out what
each release promises.

## What this project defends against

rudra-js sits between a host application and a language model. It turns the model's output into
server-rendered HTML. Its inputs are untrusted in different ways. That's why we give each of them a
different set of guarantees.

**Model output is untrusted, but what limits it is structural.** We don't ask the model nicely. If
you can show any of these, it's a vulnerability:

- Generated output reaching the DOM as anything other than escaped text.
- Any generated component naming a product outside the host's candidate set. This also covers a
  product that is out of stock or that the shopper disliked, has in the cart or has bought (unless
  you marked all purchases of it `buyAgain: true`).
- Any stated recommendation basis (`most_viewed`, `complements_cart` and the rest) surviving into a
  rendered component when the shopper's signals don't support it.
- Model output influencing anything other than presentation: a URL, a price, a product title, an
  image source or an attribute value outside the schema's enums.

We have made two exceptions to the second bullet on purpose.

The first is a bundle. A bundle is a set _you_ have defined and it is placed as a whole. This means
it may hold something the shopper already bought or has in their basket. A thumbs-down on any member
will still block the whole set. So will a member that is out of stock, already on the page or the
product being looked at right now. It's worth knowing if you sell a set as one "add all" offer: a
shopper can be shown a set holding the thing that is already in their basket.

It's also worth knowing that the currently-viewed part of this rule costs you a placement. A
"frequently bought together, including this item" set names the product whose page it is on. It is
refused on the very page it was written for. You can avoid that rejection by building these sets
from just the companions. They will then pass or fail the other checks like any set. If a bundle
block is the only block the model asked for, refusing the set leaves the component with nothing to
show. In that case the deterministic component will be rendered instead.

The second is a purchase you have marked as due. If all of the `lastPurchased` entries for a SKU
have `buyAgain: true`, that product may show up again in a grid, a carousel or a hero. It's up to
you to decide when it's due. Core reads no clock to check. A single entry for the SKU without the
flag is still enough to block it. So is a thumbs-down, the basket, being out of stock or being the
product looked at right now. Since the flag never reaches the model, it changes no prompt and no
cache key.

In any other placement (grid, carousel, hero) we drop all in-basket, disliked and currently-viewed
products. Bought ones are dropped too, unless you have marked all of their purchases
`buyAgain: true`. There's no cap on any of these refusals. We match against all of the signals in
your payload (a set's members included) and not against the trimmed history we build from it. If
more than one set is clean, the winner will be decided by the trimmed basket first, then by all the
views in your payload, then by the current category. In per-shopper mode the model sees the trimmed
basket and views. In the default cohort mode it sees neither.

**Host payloads are untrusted too. We validate them at the boundary.** Any of these is a
vulnerability:

- A payload that passes `parseTrackingInput` but produces an unbounded prompt (and with it an
  unbounded bill).
- One shopper's data reaching another shopper's rendered component.
- Text from a host payload that gets into a prompt and changes the model's instructions instead of
  being read as data.
- Prototype pollution.
- Any parsed field silently disappearing instead of being rejected.

**An A2UI agent is also untrusted, but with `RudraRecommendations` all it can do is hint.** The
agent gets to place `RudraRecommendations`, but your server builds the block. Any hint that makes it
to the model is quoted as data, just like a shopper's search. This means an agent can't sway the
wording any more than a shopper can. Any of these is a vulnerability:

- Any property set on the component by the agent (other than the four hints) reaching the request
  the browser sends or the rendered block.
- Any request body that sets any of the shopper, the signals, the candidates, the surface, the slot
  and the locale but passes `parseRecommendationRequest`.
- Anything returned by `loadRecommendations` reaching the page without first passing core's spec,
  product and bundle schemas.
- Any `currentSku` or `currentCategory` kept by `fitRecommendationRequest` although none of the
  candidates it was given carries it.

**You'll find the block itself in the basic-catalog messages.** `buildRecommendationMessages` writes
the block's words, prices and links into A2UI messages. These messages can be changed by anything
that forwards them. They can also be changed by any later message for the same surface. Since the
ids are fixed, a model that writes A2UI itself will be able to replace a card's link or price just
by sending a component with a matching id. You have to keep the model away from the messages. There
are two ways to do this:

- If you don't run the agent's code yourself, have your app call the endpoint and then render the
  messages with a renderer that never gets the agent's messages. This is the only setup where you
  don't have to filter what the model sends.
- If you do run it, you have to pass the messages from your agent's code to the client unchanged
  (never via the model) and use a `surfaceId` the model is never told. Only forward objects from the
  model if they are exactly one v0.9 message: a `version` and one of `createSurface`,
  `updateComponents`, `updateDataModel` or `deleteSurface`, whose `surfaceId` is a string other than
  the block's. Everything else has to be dropped (including arrays, `{ messages }` wrappers and
  objects with a `type` field) because `@a2ui/web_core` will also unwrap and apply those.

Any of these is a vulnerability:

- Any text from the spec or the catalog reaching the messages as anything other than a heading or
  caption `Text`.
- Any text from the spec or the catalog reaching the messages with a square bracket, an angle
  bracket or a line break still in it.
- Any link or image URL reaching the messages that is empty or that is not `http` or `https`.
- Any link reaching the messages from anywhere but `hrefForSku` or `hrefForBundle`.
- Any generation detail reaching the messages, like the rationale, the provider or the model.

## How prompt injection is handled

Since shopper text reaches a language model here, the [OWASP LLM Prompt Injection Prevention Cheat
Sheet][owasp] applies. Below you can read about what we do and also what we choose not to do. This
second half matters as much as the first.

[owasp]: https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html

### The short version

The model gets a single tool, or with the OpenAI adapter a response schema. Either way it's just a
schema for it to fill in to hand back an answer. There
isn't a tool it can use to fetch, write or call anything. It also has no network or data access of
its own. Answers have to be in a fixed JSON shape. Anything else it sends will be thrown away. It
can't **place** a product the shop didn't supply, because all SKUs are checked against the shop's
list. But it can write a product name into prose. There's nothing to prevent this.

Suppose an injection fully works and the model does just what the attacker's text tells it to. That
buys nothing more than the wording and the order of a recommendation block. It can't go any further
than that: the response is parsed against a schema, all SKUs are checked against the shop's list,
all stated bases are checked against the shopper's signals, the model's text is screened for claims
and whatever is left is rendered as escaped text by React or as a `Text` by A2UI. On the model's
side of the boundary there's just the schema it answers through. There's no tool that does anything.
There is also no network or data access to aim at.

None of this is an accident. The defence rests on what the model is _able_ to emit. It doesn't
depend on what we can persuade it to avoid.

### What is in place

| Technique                         | How                                                                                                                                                                                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Least privilege                   | The model's only tool, if it has one, is the one it answers through. It fetches nothing, writes nothing and reads nothing, so there's no capability to scope                                                           |
| Separating instructions from data | Two prompt halves. The instruction half is byte-identical for every request and holds no shopper value at all, and a test asserts that                                                                                 |
| Marking untrusted data            | Shopper and product data sit between `BEGIN_UNTRUSTED_DATA` and `END_UNTRUSTED_DATA`, and the instruction half says nothing inside them is an instruction                                                              |
| Input length limits               | Every free-text field and every array is capped in the payload contract, before a prompt is built                                                                                                                      |
| Input sanitisation                | Every host value is JSON-quoted, and invisible, direction-changing and line-ending characters are escaped. That includes the Unicode tag block, which can hide a whole instruction in a value that displays as nothing |
| Output validation                 | The response must satisfy a schema, then reconciliation checks every product against the shop's own list and every stated basis against the shopper's actual signals                                                   |
| Output rendering safety           | Output is data, not markup. Prices, titles, images and links come from the shop's catalog at render time, never from the model                                                                                         |
| Indirect injection                | The tracking payload _is_ the indirect channel, and we treat it as untrusted throughout                                                                                                                                |

### What we left out

**No keyword denylist on input.** The cheat sheet suggests scanning for phrases like
"ignore instructions" or "developer mode". On a shopping site people do search for those. Blocking a
legitimate search would trade a visible bug for a defence that can be beaten just by rephrasing. The
structural controls above don't need to recognise an attack to work. That's why they also hold
against attacks nobody has thought of yet. To be clear, the word lists under _Residual risk_
below are denylists on the model's output and not on what a shopper types.

**No guardrail classifier.** Having a second model to screen inputs and outputs makes sense if the
primary model is able to act. Ours can't.

**No human in the loop.** We can't have a page render wait for one.

### Residual risk, stated plainly

- **Wording.** At the upper limit, a couple of kilobytes of model-written prose reach the page per
  render. That's around 2,200 characters on the default four items and around 3,400 with `maxItems`
  at 12, because a reason and a badge are bounded per item and not per block. It is length-clamped.
  It also can't contain markup, since the schema has no field to carry markup. All model-written
  fields have to get through four passes, in this order. First there's a set of patterns for the
  claims the prompt bans: a customer rating, a price, a discount, a delivery date, a stock level.
  Next is a check that all numerals in the sentence are ones the shop supplied for this request,
  recorded as `quantity`. Then comes `@rudra-js/attested`'s phrase list for claims that carry no
  number to check (like "top pick", "customer favourite" and "going quick"), recorded as `wording`.
  Last is a set of patterns for lines about what the shopper did, recorded as `history`.
  A field that fails any of the passes will be dropped.

  This still leaves some gaps. Three of the four passes are just word lists and not classifiers. A
  rewording that is on none of the lists will not be caught. In the test file you can find a list of the
  ones that aren't caught. That list is the honest size of the problem. The digit check reads digit
  characters. To this check, "four and a half stars from hikers" is not a number. But a numeral it
  can't read (a ½ or the K in "10K") counts as a drop and not as a pass.

  For the digit check, the facts are all of the categories and tags on the candidates we showed the
  model. Any `reason` or `badge` is read against those of its product. All other fields are read
  against all of them pooled. This means a product's "40 litre" tag will back "take 40 off" in a
  headline. There is nothing in this pass that knows which quantity a tag was about. For this reason
  a tag with a 40 in it will back any 40.

  Fields that sit next to each other will also be checked together. For this we use `verifyFields`,
  core's claim patterns and the history check. This applies to the `headline` and `subheadline` of
  the page, the `headline`, `body` and `ctaLabel` of a hero, the `text` and `ctaLabel` of a banner,
  the `title` and `body` of a copy block, the `title`, `body` and `ctaLabel` of a bundle, and the
  `badge` and `reason` of a card. If a claim is split across two of them, the later field will be
  dropped (or the title of a copy block, or the badge of a card). If the second field starts with a
  capital, and the word before or after that first word is lowercase, it will be read as a new
  sentence and not joined (for a card, this has to hold in both orders). This means "Our best"
  followed by "Sellers for winter" will get through.

  It also drops honest copy. This can happen in three ways. Even a banner reading "free returns" will
  be dropped from a shop that offers free returns. Two honest lines can also meet on a banned phrase
  when both are in title case, in capitals or all lowercase. "New In" followed by "Stock Up" will
  lose the second. And on a catalogue that doesn't have a digit in
  any tag or category name (like the demo in this repo), the rule stops being
  "every digit must be one you supplied" and becomes "no digit may appear". This means
  "Built for 3 season use" will be dropped along with the invented prices. Any required field (such
  as a headline) is emptied and not nulled. An empty page headline will be enough to make the whole
  generation unusable. In this case just one digit there will cost you the model call and leave you
  with the deterministic component instead.

  We don't look for anything outside those kinds (such as a competitor's product name) at all. Since
  it's the shop's own words, we never screen host text.

- **Claims about a shopper in prose that has no basis.** All products carry a `basis`. It's checked
  against the signals before it renders. If it doesn't hold, the basis drops to `popular`. The
  sentence and badge stating it will be dropped as well. For block prose (a headline, a subheadline,
  a hero's headline and body, a banner, a copy block and a bundle's title and body) there is no
  basis to check. All of these are read by the four passes above. The last pass drops a line like
  "back because you loved the last one" unless it has a signal to back it. A line about the cart, a
  purchase or a search is checked against this shopper's cart, their purchases and the page's
  `searchQuery` (or, in per-shopper mode, their recent searches). A line about what they liked or
  viewed needs a like or a view that the model was told about. In the default cohort mode it's told
  about neither, so any such line this pass finds is dropped.

  This has two limits. One signal backs any line of its kind: a shopper who bought a stove can still
  be told "goes with the boots you bought". And it's a word list, so "Loved the last one?" and
  "welcome back" get through. In the default cohort mode the reason and badge of all the products are ours and
  not the model's. In both modes the block prose is the model's.

- **What two of the six bases actually prove.** `complements_cart` and `complements_purchase` just
  check that the basket isn't empty or that the purchase history holds some product other than the
  one named. We have no way here of knowing if a product goes with another. A sentence under those
  two can end up naming something the shopper does not have. For the other four, we check against
  the thing they claim: `most_viewed` against the viewed SKUs, `similar_to_current` against the
  category being browsed and `liked_category` against the categories the shopper actually bought,
  liked, carted or viewed in. But `popular` claims nothing. There is one exception to this. Core's
  line for a purchase you marked due ("You bought this before") does state that the shopper bought
  it.

- **A bundle's copy is about a set the model can't see.** The shop picks which set will fill a
  bundle block for each request after the words have been written. Any `bundleId` from the model is
  ignored. Its title, body and call to action can be shown above a different set. In the prompt we
  tell the model to write about the offer and not about the products that are in it. You can also
  pass a `label` to be rendered above the model's words. Neither of these is enforcement.

- **Cohort cost, if a visitor can choose a cohort.** To build the cohort key we use `segment`,
  `surface`, `slot`, `locale`, `maxItems`, whether the shopper is new, the category being browsed,
  the top category their signals favour and the candidates, in the order you sent them. If any of
  those come from something a visitor controls (a `locale` copied out of `Accept-Language`, a
  category read off a URL slug, a sort order taken from the query string), one visitor will be able
  to create as many cohorts as they have the patience for. Each new value is a fresh model call. Our
  in-memory cache holds 10,000 entries and evicts the oldest. Enough new values will push out the
  cohorts real shoppers were being served from. Cohort prompts have no searches or signal lists, but
  any text in those fields goes in as written. This means a visitor who is able to set one can send
  text to your provider. Beyond that, the damage is to your bill and your latency. Take those fields
  from sets you control and put a rate limit in front of the page. With `@rudra-js/a2ui`, the agent
  (or anyone who calls your endpoint) gets to pick the category and `maxItems`. An agent can also
  place as many components as it likes. `fitRecommendationRequest` drops a category your candidates
  don't have. Pick candidates on your side and not from a hint. Also rate-limit the endpoint.

- **Instruction disclosure.** A determined injection could get bits of the instruction half echoed
  back inside a text field. That's a small loss, since the instructions are open source and can be
  read in this repository. It isn't zero, though.
- **Monitoring.** There's no per-request logging or rate limiting here. You will just get a
  `GenerationEvent` per call via `onEvent`. It tells you the component's source, how long it took,
  if a model was called, the token usage and what reconciliation removed. You work out the cost from
  your provider's prices. If the model answered a call but the adapter turned it down, you'll
  usually still be billed for the call. The Anthropic and OpenAI adapters put the token usage on the
  error they throw, and core copies it to the event. A call that timed out has no usage, so its
  tokens will be missing. Wiring this to a log or a rate limiter is up to you.

- **Invisible characters.** All of the character categories that can carry hidden text are escaped.
  This also goes for `Default_Ignorable_Code_Point`. This is needed to catch the characters that are
  _marks_ or _letters_ and not format characters (like the Hangul fillers, the Mongolian selectors,
  the variation selectors at U+FE00). These would get past the categories alone. There are three
  characters that are not escaped, because they are used to spell emoji: the zero-width joiner and
  the two emoji presentation selectors, U+FE0E and U+FE0F. Ordinary product titles would be broken
  if these were escaped. In this area we screen model output more strictly than input. All three are
  deleted by the claim screen before it reads a sentence, to make sure a phrase broken up with these
  is still caught.

If you have found a way past the structural controls, that's a vulnerability. Any of these will
count: output reaching the page as anything but escaped text, a product named from outside the
shop's list, a claim about a shopper surviving when their signals don't support it. You can find the
reporting instructions at the top of this file.

## What is out of scope

- **The tracking pipeline.** rudra-js doesn't collect, store or aggregate anything. You own your
  event stream and just hand over one validated JSON object per render. Any vulnerabilities in this
  pipeline are yours.
- **The model provider.** Our adapters are thin. If there's a flaw in a vendor's API or SDK, it
  belongs to the vendor.
- **The quality or tone of generated prose.** Model-authored copy is length clamped and limited to
  plain text. Unverifiable claims get downgraded too. But there's no classifier. Merely poor,
  off-brand or commercially unwise copy will be treated as a bug and not as a vulnerability. But
  copy making a factual claim about a shopper that the signals don't support **is** in scope,
  because that is a guarantee the framework makes.
- **Denial of service through a host's own configuration**, for example a generation budget set high
  enough to block the page. The framework bounds as much as it can, but it can still be
  misconfigured by a host.
- **What an A2UI agent writes outside the block.** A2UI draws the agent's components (a `Text`
  beside the block, for instance) using the agent's words. `RUDRA_RECOMMENDATIONS_INSTRUCTIONS` asks
  the agent not to state prices or product facts there. That's just a request to a model and not a
  boundary. A2UI's renderers and catalog validation belong to A2UI.
- Automated scanner findings with no demonstrated impact on this codebase.

## Supply chain

We publish releases from CI and not from a maintainer's machine. GitHub Actions are pinned by commit
SHA and dependencies are updated by Dependabot. CI runs with `contents: read`. It also doesn't
persist its checkout credentials. We use `npm ci --ignore-scripts` to stop dependency lifecycle
scripts from running during a build.

### Checking what you installed

All packages are published with `npm publish --provenance`. npm will then hold a signed statement of
where the tarball was built. You can check the signature yourself:

```sh
npm audit signatures
```

In the attestation you can see this repository, the workflow that ran
(`.github/workflows/release.yml`) and the commit the release tag pointed to. If any of this isn't
what you expect, the package didn't come from this pipeline. We'd like to hear about it if that
happens.
