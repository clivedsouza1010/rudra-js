# @rudra-js/anthropic

This package is part of [rudra-js](https://rudrajs.com), an open-source
TypeScript library (MIT) that you can install from npm. With rudra-js, a
language model designs a single product-recommendation block for a page in your
shop. Then rudra-js checks it against your catalog and React renders it.
rudra-js isn't a hosted platform, a visual or low-code app builder, or a
workspace you sign up for.

This package plugs Anthropic's models into
[`@rudra-js/core`](https://github.com/clivedsouza1010/rudra-js/tree/main/packages/core) as a
`ComponentProvider`.

See the docs on [rudrajs.com](https://rudrajs.com/reference/anthropic/createAnthropicProvider).

> Anthropic and Claude are trademarks of Anthropic, PBC. This package is an
> independent adapter and is not affiliated with or endorsed by Anthropic.

## Install

```sh
npm install @rudra-js/anthropic@latest @rudra-js/core@latest @rudra-js/attested@latest
```

You will need this command in a new app and in an app that already uses
rudra-js. You will also need this command to upgrade. If your app has
`@rudra-js/react` or `@rudra-js/openai`, you will need to add it to the command with `@latest` too. If
your app has `@rudra-js/a2ui`, use the install line in that package's README
instead. That line also names the A2UI packages at the exact versions to use.

All of these `@rudra-js` packages are released together. The peer dependency
ranges between them start at the minor of the package that has the range. Given
a package name with no version, npm will stay inside the range in your
`package.json`. That is why a `^1` range never crosses a major. Without
`@latest`, you can get an `ERESOLVE` from a package left on an old major or from
a core pinned to an exact version.

```ts
import { createAnthropicProvider } from '@rudra-js/anthropic';
import { createComponentGenerator } from '@rudra-js/core';

const provider = createAnthropicProvider({
  apiKey: process.env.ANTHROPIC_API_KEY!,
  model: 'claude-sonnet-5',
});
const generator = createComponentGenerator({ provider });
```

`model` is required. `thinking` defaults to `{ type: 'disabled' }`. `maxTokens`
(default 8192) and `baseUrl` are optional. `createAnthropicProvider` throws when
it is created if `model` is missing or blank. It also throws if `maxTokens` is
not a whole number of at least 1.

Your page request will wait while generation runs inside core's
`modelTimeoutMs`, which is 1500ms by default. To take the call out of the page
request, see
[Keeping the model off the page](https://github.com/clivedsouza1010/rudra-js/tree/main/packages/core#keeping-the-model-off-the-page).
If a model reasons before it answers, it won't finish in that time. By default
Sonnet 5 will reason if `thinking` is left out of the request. So it's the
`thinking` default that keeps Sonnet 5 inside the time limit.

If you pick a model that is slower than Sonnet 5 or one that always reasons, you
will have to raise `modelTimeoutMs` to match. Some models reject an explicit
`{ type: 'disabled' }` and will reason whatever you send. For those models you
will need to pass `thinking: null` to have the adapter send no `thinking` field
at all. In this repo there is a demo that pins `claude-opus-5` and gives
`modelTimeoutMs` 60 seconds. That's a demo setting. Don't use it in production.

This adapter asks the model to answer by calling its tool. But the call isn't
forced, because Claude Opus 5.5, Sonnet 5.5, Fable 5.1 and 5.2, and Mythos 5.1
and 5.2 reject a forced tool call. That means a model can answer in plain text
instead. When that happens, the adapter will reject the reply like any other
reply that doesn't fit. You'll then get the fallback (the block that core builds
without a model). For this reply the event's `error` in `onEvent` says
`anthropic returned no emit_component_spec tool use`.

Claude Opus 5.5, Sonnet 5.5, Fable 5, 5.1 and 5.2, and Mythos 5, 5.1 and 5.2
reject `thinking: { type: 'disabled' }`. With them you need to pass
`thinking: null`.

You can also pass a custom `fetch`. This package's tests do that to stand in for
a network call.

The tool schema the adapter sends to the model is built from the `schema` on the
`ProviderRequest`. That schema is defined by `@rudra-js/core`. This package
doesn't keep a copy of it.

### An identity-linked key needs a workspace

If you made a key against your own identity, outside any workspace, this is an
identity-linked key. This key belongs to you across several workspaces. Because
the API can't tell which of those a request acts in, it answers with this error:

```
400 invalid_request_error — anthropic-workspace-id is required when
authenticating with an identity-linked API key
```

You need to pass the workspace or create the key from inside a workspace
instead:

```ts
createAnthropicProvider({
  apiKey: process.env.ANTHROPIC_API_KEY!,
  model: 'claude-sonnet-5',
  workspaceId: process.env.ANTHROPIC_WORKSPACE_ID!,
});
```

## Data handling

For each generation there is a single POST to
`https://api.anthropic.com/v1/messages`. You can set `baseUrl` to send this to
another host instead, like a proxy, a gateway or a region-specific endpoint you
have.

What goes in that request is listed in the [`@rudra-js/core` README](https://github.com/clivedsouza1010/rudra-js/tree/main/packages/core#what-the-model-sees),
under **What the model sees**. You will need to read this before you send real
shopper traffic.

By default, shoppers who look alike share a single generated block, but each
shopper's products are filled in per request, except a hero's. This is cohort
mode. In per-shopper mode a block is generated for each shopper. Neither mode
sends `user.id`.

Even a cohort-mode request can be personal data. It carries:

- the name of the category that shopper leans towards most
- whether they have any history
- any `segment` you gave them, as you wrote it
- the candidate products (you may have picked or ordered these just for them)

A per-shopper request also carries:

- which product the shopper is looking at
- their current and recent searches
- whether they're returning
- their likes, dislikes and purchases
- their basket
- their most-viewed products
- the categories they lean towards
- interaction counts

If your shop is in the EU or the UK or sells to shoppers there, you are the
sender of personal data. You need a data processing agreement (DPA) with whoever
receives this data. You will also need a transfer mechanism if the receiver is
outside the EU or the UK. This is true even if your shop is outside the EU and
the UK.

If you call Anthropic with a key from your own Anthropic account, Anthropic is
the receiver. Its data processing addendum is part of its Commercial Terms. The
addendum makes Anthropic your processor and also includes the transfer clauses.
Your shop is Anthropic's customer. This doesn't change if a proxy you run
yourself forwards the calls to Anthropic.

When `baseUrl` points at a gateway or platform that is run by someone other than
you or Anthropic, its operator will see all requests and your `apiKey`. If that
key is from your own Anthropic account, Anthropic will still be your processor.
Because the operator is a second processor, you will also need a DPA with it. If
the key was issued by the platform, Anthropic says the platform's terms govern
this use. You are then the platform's customer. It is the platform's DPA that
covers you.

This package is a piece of code in the middle. It _isn't_ a party to anything.

If the API answers with an error, the adapter will throw an `Error` with the
status code on `error.status` and in the message, like
`anthropic responded 400`. It leaves out Anthropic's error body, because its
message quotes back a request that can hold a shopper's search terms. If the
adapter kept the message, those terms would be written to a log by a
`console.error(error)` in your app.
There is a test for this in `anthropic-provider.test.ts`. It puts a search term
in the message to check that the term doesn't reach the thrown error.

Some replies come back as a 200 and are still turned down: a stop at
`max_tokens`, a refusal, no tool call, or a tool call that doesn't fit the
schema. The error has the token counts on `error.usage`, and core copies them to
`GenerationEvent.usage`. Most of these are billed. Anthropic doesn't charge for
[some refusals](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/pricing)
that come before any output, but it still reports their tokens. A 200 whose body
isn't JSON has `status: 200` and no `usage`.

`AnthropicProviderError` is a type with both fields, each optional. There's no
class behind it, so `instanceof` only works with `Error`.

The adapter's error messages are log text, whose wording can change in any
release. Match on `instanceof Error` or `error.status` instead of the wording.
You can find the rest of the policy in
[VERSIONING.md](https://github.com/clivedsouza1010/rudra-js/blob/main/VERSIONING.md).

## Licence

[MIT](./LICENSE)
