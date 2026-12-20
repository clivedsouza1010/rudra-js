# @rudra-js/openai

This package is part of [rudra-js](https://rudrajs.com), an open-source
TypeScript library (MIT) that you can install from npm. With rudra-js, a
language model designs a single product-recommendation block for a page in your
shop. The block is checked against your catalog by rudra-js and then rendered by
React. You don't sign up for rudra-js: it isn't a hosted platform, a workspace,
or a visual or low-code app builder.

This package plugs OpenAI's models into
[`@rudra-js/core`](https://github.com/clivedsouza1010/rudra-js/tree/main/packages/core)
as a `ComponentProvider`. Because it speaks OpenAI's Chat Completions format, it
can also be used with other servers that speak it, like OpenRouter, Azure
OpenAI, vLLM, Ollama, LiteLLM and Groq.

> OpenAI and GPT are trademarks of OpenAI. This package is developed
> independently and is not affiliated with, endorsed by or sponsored by OpenAI.

> **Not on npm yet.** The install below fails until the first release that includes it.

## Install

```sh
npm install @rudra-js/openai@latest @rudra-js/core@latest @rudra-js/attested@latest
```

You will need this command in a new app and in an app that already uses
rudra-js. You will also need it to upgrade. If your app has `@rudra-js/react` or
`@rudra-js/anthropic`, add those to the command with `@latest` as well. For an
app with `@rudra-js/a2ui`, use the install line in that package's README instead
and add `@rudra-js/openai@latest` to it.

All of these `@rudra-js` packages are released together. The peer dependency
ranges between them start at the minor of the package that has the range. When
npm is given a package name with no version, it will stay inside the range in
your `package.json`. That is why a `^1` range never crosses a major. Without
`@latest`, you can get an `ERESOLVE` from a package left on an old major or from
a core pinned to an exact version.

```ts
import { createOpenAIProvider } from '@rudra-js/openai';
import { createComponentGenerator } from '@rudra-js/core';

const provider = createOpenAIProvider({
  apiKey: process.env.OPENAI_API_KEY!,
  model: 'gpt-6.3-astra',
  reasoningEffort: 'low',
});
const generator = createComponentGenerator({ provider });
```

You have to give a `model`. `baseUrl` defaults to `https://api.openai.com/v1`.
`maxTokens` (default 8192) is sent as `max_completion_tokens`. That count also
includes the tokens a model spends on reasoning. `createOpenAIProvider` throws
when it is created if `model` is missing or blank. It also throws if `maxTokens`
isn't a whole number of at least 1 or if `responseFormat` isn't one of the two
values described below.

If your key can reach more than one OpenAI organization or project, `headers`
can be used to pick the one the request should run and bill under, for example
`headers: { 'OpenAI-Project': 'proj_abc123' }`. Anything in `headers` will be
added to the request, replacing a header of the same name (`Authorization`
included). `createOpenAIProvider` throws if your `apiKey` or a header value has
something an HTTP header can't hold, like a line break. Its error names the
option, not the value.

You can also pass a custom `fetch`. This package's tests do that to stand in for
a network call.

### Reasoning and the time limit

Your page request will wait while generation runs inside core's `modelTimeoutMs`
(1500ms by default). To take the call out of the page request, see [Keeping the
model off the
page](https://github.com/clivedsouza1010/rudra-js/tree/main/packages/core#keeping-the-model-off-the-page).

`reasoning_effort` is only sent if you set `reasoningEffort`. If you don't, a
model will reason at its default level. For several of OpenAI's current models
that default is `medium`. At that level a model won't be able to finish in
1500ms. Since models don't agree on the values they take, no default here would
work everywhere. GPT-6 Astra, GPT-6.1 Sol and the GPT-6.2 models reject `'none'`
with a 400, while gpt-6.3-astra will take only `'low'` to `'xhigh'`. OpenAI's
[reasoning guide](https://developers.openai.com/api/docs/guides/reasoning) has
the list of values for each model. A model that doesn't reason, like GPT-4.1,
rejects the field entirely. Set `reasoningEffort` to the lowest value your model
accepts. You will also need to raise `modelTimeoutMs` to match the model you
pick.

On other servers, only set `reasoningEffort` if you know the model takes it.
Ollama answers 400 when a model without thinking gets any value but `'none'`.
vLLM turns thinking on for any value but `'none'`.

### How the answer comes back

The adapter asks for JSON with `response_format` set to `json_schema` and
`strict: true`. The schema comes from the `schema` on the `ProviderRequest`.
That schema is defined by `@rudra-js/core`. This package doesn't keep a copy of
it. Since OpenAI's strict mode rejects `oneOf`, the adapter writes it as
`anyOf`. To stay on the keywords OpenAI and Groq document, it also writes a
`const` as an `enum` with one value and leaves out `$schema`. There is a test in
this package to check that core's schema fits strict mode after those changes.

For a server or model that has JSON mode but no schema support, pass
`responseFormat: 'json_object'`. The adapter will then add the schema to the end
of the system message and ask for a single JSON object. It is kept to one system
message because some models' chat templates turn down a second one. In that mode
nothing holds the model to the schema. Expect more of its replies to be turned
down.

Either way, the reply is checked against core's schema. If it doesn't fit, it
will be rejected and you will get the fallback (the block that core builds
without a model). A refusal, a stop at `maxTokens` and a stop by a content
filter will also be rejected, each with an error of its own. That error shows up
as the event's `error` in `onEvent`.

### Other servers

For `baseUrl`, use the part of the server's address that comes before
`/chat/completions`. `apiKey` always goes out as `Authorization: Bearer`.
`createOpenAIProvider` throws if `baseUrl` has a user name, password or query in
it.

| Server        | `baseUrl`                                          | What to know                                                                                                                     |
| ------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| OpenRouter    | `https://openrouter.ai/api/v1`                     | Whether the schema is enforced depends on which provider serves the model.                                                       |
| Azure OpenAI  | `https://YOUR-RESOURCE.openai.azure.com/openai/v1` | `model` is your deployment name, not the model's name.                                                                           |
| vLLM          | `http://localhost:8000/v1`                         | It ignores fields it doesn't know, like `store`.                                                                                 |
| Ollama        | `http://localhost:11434/v1`                        | It ignores the key, so any string will do for `apiKey`.                                                                          |
| LiteLLM proxy | `http://localhost:4000/v1`                         | It can reject `store` for a model whose provider doesn't take it. Pass `store: null` then, or turn on its `drop_params`.         |
| Groq          | `https://api.groq.com/openai/v1`                   | Strict schemas work on only a few models, such as the `openai/gpt-oss` ones. For the rest, pass `responseFormat: 'json_object'`. |

The table is based on each server's documentation or source code. This package's
tests don't run against these servers, only against a stand-in `fetch`.

## Data handling

There is a single POST to `{baseUrl}/chat/completions` for each generation. By
default that is `https://api.openai.com/v1/chat/completions`.

What goes in that request is listed in the [`@rudra-js/core`
README](https://github.com/clivedsouza1010/rudra-js/tree/main/packages/core#what-the-model-sees),
under **What the model sees**. You will need to read that before you send real
shopper traffic.

The default is cohort mode. A single generated block is shared by shoppers that
look alike, but each shopper's products are filled in per request, apart from a
hero's. In per-shopper mode a block will be generated for each shopper. Neither
mode sends `user.id`.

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
sender of personal data. You will need a data processing agreement (DPA) with
whoever receives it. If the receiver is outside the EU or the UK, you will also
need a transfer mechanism. This holds even when your shop is outside the EU and
the UK.

If you call OpenAI with a key from your OpenAI account, the receiver will be
OpenAI. Its Data Processing Addendum is part of the Services Agreement that
covers API use. There is nothing separate to sign. The addendum makes OpenAI
your processor. It also includes the transfer terms. For customers in the EEA
and Switzerland, the contract is with OpenAI Ireland.

The adapter sends `store: false`. This means OpenAI won't keep the completion
for its dashboard, evals or distillation. Your project's logging setting would
decide if it weren't for `store: false`. Abuse monitoring is not affected by
`store`. By default OpenAI keeps abuse-monitoring logs for up to 30 days. Those
logs can hold prompts and replies. Zero data retention needs OpenAI's approval.
Pass `store: true` to ask OpenAI to keep completions. Even then they won't be
kept for a project that has logging turned off or zero data retention. You can
also pass `store: null` to leave out the `store` field altogether.

If `baseUrl` points at a gateway or platform run by someone other than you or
OpenAI, its operator will see all requests and your `apiKey`. That operator is a
processor as well. You will need a DPA with it. If the key was issued by the
platform, like Azure, Groq or OpenRouter, you are the platform's customer and
its terms are the ones that cover you. On OpenRouter, providers that keep or
train on data can be used unless your account's privacy settings rule them out.

This package is just a piece of code in the middle. It _isn't_ a party to
anything.

If the server answers with an error, the adapter will throw an `Error` that
carries the status code and the error's `type`, `code` and `param`, like
`openai responded 400 (invalid_request_error, unsupported_value, reasoning_effort)`.
The error's message is left out because it can quote back part of a request that
holds a shopper's search terms. If the adapter kept it, a `console.error(error)`
in your app would write those terms to a log. For that reason the adapter also
leaves out the words of a refusal, the text of a reply that isn't JSON and the
key names in JSON that doesn't fit the schema. There are tests in
`openai-provider.test.ts` that put a search term in each of these, to check that
it doesn't end up in the thrown error.

The adapter's error messages are log text. Their wording can be changed in any
release. Match on `instanceof Error` and not on the wording. You can find the
rest of the policy in
[VERSIONING.md](https://github.com/clivedsouza1010/rudra-js/blob/main/VERSIONING.md).

## Licence

[MIT](./LICENSE)
