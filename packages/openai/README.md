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
when it is created if `model` is missing or blank, or if `maxTokens` isn't a
whole number of at least 1.

If your key can reach more than one OpenAI organization or project, `headers`
can be used to pick the one the request should run and bill under, for example
`headers: { 'OpenAI-Project': 'proj_abc123' }`. Anything in `headers` will be
added to the request, replacing a header of the same name (`Authorization`
included).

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
work everywhere. OpenAI's [reasoning
guide](https://developers.openai.com/api/docs/guides/reasoning) has the list of
values for each model. A model that doesn't reason rejects the field entirely.
Set `reasoningEffort` to the lowest value your model accepts. You will also need
to raise `modelTimeoutMs` to match the model you pick. On other servers, only
set it if you know the model takes it.

### How the answer comes back

This adapter asks for JSON with `response_format` set to `json_schema` and
`strict: true`. Its schema comes from the `schema` on the `ProviderRequest`.
That schema is defined by `@rudra-js/core`. This package doesn't keep a copy of
it.

Then the reply is checked against core's schema. If it doesn't fit, it will be
rejected and you will get the fallback (the block that core builds without a
model). A refusal, a stop at `maxTokens` and a stop by a content filter will
also be rejected, each with an error of its own. That error shows up as the
event's `error` in `onEvent`.

### Other servers

For `baseUrl`, use the part of the server's address that comes before
`/chat/completions`: `https://openrouter.ai/api/v1` for OpenRouter,
`http://localhost:11434/v1` for Ollama. On Azure OpenAI it's
`https://YOUR-RESOURCE.openai.azure.com/openai/v1`. Your deployment name goes in
`model` there, not the model's name. `apiKey` always goes out as
`Authorization: Bearer`. Use `headers` if a server wants it somewhere else.
Strict JSON schemas have to work on that server too. On Groq only a few models
do, such as the `openai/gpt-oss` ones. On OpenRouter, whether the schema is
enforced depends on which provider serves the model. This package's tests use a
stand-in `fetch`, not these servers.

## Data handling

There is a single POST to `{baseUrl}/chat/completions` for each generation. By
default that is `https://api.openai.com/v1/chat/completions`.

That request's contents are listed in the [`@rudra-js/core`
README](https://github.com/clivedsouza1010/rudra-js/tree/main/packages/core#what-the-model-sees),
under **What the model sees**. You will need to read that before you send real
shopper traffic. Even a cohort-mode request can be personal data.

If your shop is in the EU or the UK or sells to shoppers there, you are the
sender of personal data. You will need a data processing agreement (DPA) with
whoever receives it. If the receiver is outside the EU or the UK, you will also
need a transfer mechanism. This holds even when your shop is outside the EU and
the UK.

If you call OpenAI with a key from your OpenAI account, the receiver will be
OpenAI. Its Data Processing Addendum is part of the Services Agreement that
covers API use. There is nothing separate to sign. That addendum makes OpenAI
your processor. It also includes the transfer terms. For customers in the EEA
and Switzerland, the contract is with OpenAI Ireland.

This adapter sends `store: false`. This means OpenAI won't keep the completion
for its dashboard, evals or distillation. Abuse monitoring isn't affected by
that. By default OpenAI keeps abuse-monitoring logs for up to 30 days. Those
logs can hold prompts and replies. Pass `store: true` to ask OpenAI to keep
completions. If a proxy like LiteLLM rejects the `store` field, turn on its
`drop_params`.

If `baseUrl` points at a gateway or platform run by someone other than you or
OpenAI, its operator will see all requests and your `apiKey`. That operator is a
processor as well. You will need a DPA with it. If the key was issued by the
platform, like Azure, Groq or OpenRouter, you are the platform's customer and
its terms are the ones that cover you. On OpenRouter, providers that keep or
train on data can be used unless your account's privacy settings rule them out.

This package is just a piece of code in the middle. It _isn't_ a party to
anything.

If the server answers with an error, the adapter will throw an `Error` with the
status code on `error.status` and in the message, like `openai responded 400`.
It leaves out the error's body, the words of a refusal and any text from the
reply. Those can quote a shopper's search terms. If the adapter kept them, a
`console.error(error)` in your app would write those terms to a log.

Some replies come back as a 200 and are still turned down: a stop at the token
limit, a content filter, a refusal, no content, or content that isn't JSON or
doesn't fit the schema. If the server sent token counts, the error has them on
`error.usage` and core copies them to `GenerationEvent.usage`. A 200 whose body
isn't JSON has `status: 200` and no `usage`.

`OpenAIProviderError` is a type with both fields, each optional. There's no
class behind it, so `instanceof` only works with `Error`.

The adapter's error messages are log text. Their wording can be changed in any
release. Match on `instanceof Error` or `error.status` and not on the wording.
You can find the rest of the policy in
[VERSIONING.md](https://github.com/clivedsouza1010/rudra-js/blob/main/VERSIONING.md).

## Licence

[MIT](./LICENSE)
