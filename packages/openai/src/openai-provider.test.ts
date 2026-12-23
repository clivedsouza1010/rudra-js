import { inspect } from 'node:util';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createComponentGenerator,
  createNullSpecCache,
  generatedSpecSchema,
  type GeneratedSpec,
  type GenerationEvent,
} from '@rudra-js/core';
import {
  createOpenAIProvider,
  type OpenAIProviderError,
  type OpenAIProviderOptions,
} from './openai-provider.js';
import { strictJsonSchema } from './strict-schema.js';

const spec: GeneratedSpec = {
  tone: 'neutral',
  headline: 'Picked for you',
  subheadline: null,
  blocks: [
    {
      kind: 'grid',
      title: null,
      columns: 2,
      items: [
        {
          sku: 'RJ-00001',
          basis: 'popular',
          reason: 'A dependable pick',
          badge: null,
          emphasis: 'normal',
        },
      ],
    },
  ],
  rationale: 'Test fixture.',
};

const MODEL = 'gpt-5.5';

const answer = (body: unknown, status = 200): typeof globalThis.fetch =>
  vi.fn(
    async () => new Response(JSON.stringify(body), { status }),
  ) as unknown as typeof globalThis.fetch;

const answerText = (body: string, status: number): typeof globalThis.fetch =>
  vi.fn(async () => new Response(body, { status })) as unknown as typeof globalThis.fetch;

// refusal is null on a normal OpenAI reply, so the fixture sends it that way.
const chatAnswer = (
  content: unknown,
  choice: { finish_reason?: string; refusal?: string } = {},
) => ({
  choices: [
    {
      finish_reason: choice.finish_reason ?? 'stop',
      message: {
        content:
          typeof content === 'string' || content === null ? content : JSON.stringify(content),
        refusal: choice.refusal ?? null,
      },
    },
  ],
  usage: { prompt_tokens: 11, completion_tokens: 3 },
});

const request = (signal = new AbortController().signal) => ({
  system: 'SYSTEM',
  user: 'USER',
  schema: generatedSpecSchema,
  signal,
});

const callOf = (fetch: typeof globalThis.fetch, index = 0) =>
  (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[index]!;

const sentBodyOf = (fetch: typeof globalThis.fetch): unknown =>
  JSON.parse(String(callOf(fetch)[1].body));

// store is false because a request can carry shopper data. reasoning_effort is left out
// because models disagree on which values they take.
const defaultBody = {
  model: MODEL,
  messages: [
    { role: 'system', content: 'SYSTEM' },
    { role: 'user', content: 'USER' },
  ],
  response_format: {
    type: 'json_schema',
    json_schema: {
      name: 'component_spec',
      strict: true,
      schema: strictJsonSchema(generatedSpecSchema),
    },
  },
  max_completion_tokens: 8192,
  store: false,
};

describe('the request', () => {
  it.each([
    ['the defaults', {}, {}],
    ['maxTokens 1', { maxTokens: 1 }, { max_completion_tokens: 1 }],
    ["reasoning effort 'none'", { reasoningEffort: 'none' }, { reasoning_effort: 'none' }],
    ['store true', { store: true }, { store: true }],
  ] satisfies [string, Partial<OpenAIProviderOptions>, object][])(
    'posts %s to Chat Completions',
    async (_label, change, sent) => {
      const fetch = answer(chatAnswer(spec));

      await createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch, ...change }).generate(
        request(),
      );

      expect(callOf(fetch)[0]).toBe('https://api.openai.com/v1/chat/completions');
      expect(callOf(fetch)[1].method).toBe('POST');
      expect(sentBodyOf(fetch)).toEqual({ ...defaultBody, ...sent });
    },
  );

  it('sends the key as a bearer token, with any extra headers', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({
      apiKey: 'sk-test',
      model: MODEL,
      headers: { 'OpenAI-Project': 'proj_1' },
      fetch,
    });

    await provider.generate(request());

    expect(callOf(fetch)[1].headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer sk-test',
      'openai-project': 'proj_1',
    });
  });

  it('lets an extra header replace a default of the same name, whatever its case', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      headers: { Authorization: 'Bearer from-a-token-service' },
      fetch,
    });

    await provider.generate(request());

    expect(callOf(fetch)[1].headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer from-a-token-service',
    });
  });

  it('hands each call its own copy of the headers', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());
    await provider.generate(request());

    expect(callOf(fetch, 1)[1].headers).not.toBe(callOf(fetch)[1].headers);
  });

  it('trims every trailing slash off baseUrl, not just one', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      baseUrl: 'http://localhost:11434/v1///',
      fetch,
    });

    await provider.generate(request());

    expect(callOf(fetch)[0]).toBe('http://localhost:11434/v1/chat/completions');
  });

  it('does not call out when the caller has already given up', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = answer(chatAnswer(spec));

    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch });

    await expect(provider.generate(request(controller.signal))).rejects.toThrow(/abort/i);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('names itself and its model, because both are recorded on every spec', () => {
    const provider = createOpenAIProvider({ apiKey: 'k', model: 'gpt-5.5-mini' });

    expect(provider.name).toBe('openai');
    expect(provider.model).toBe('gpt-5.5-mini');
  });
});

describe('the reply', () => {
  it('returns the spec the model produced', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(spec)),
    });

    await expect(provider.generate(request())).resolves.toMatchObject({ spec });
  });

  it('takes the spec when the model wraps it in a single key', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer({ spec })),
    });

    await expect(provider.generate(request())).resolves.toMatchObject({ spec });
  });

  it.each([
    [
      'no cache detail',
      { prompt_tokens: 11, completion_tokens: 3 },
      { inputTokens: 11, outputTokens: 3 },
    ],
    [
      'a null cache detail',
      { prompt_tokens: 11, completion_tokens: 3, prompt_tokens_details: null },
      { inputTokens: 11, outputTokens: 3 },
    ],
    [
      'cache reads and writes, counted apart from input',
      {
        prompt_tokens: 1200,
        completion_tokens: 300,
        prompt_tokens_details: { cached_tokens: 1000, cache_write_tokens: 150 },
      },
      { inputTokens: 50, outputTokens: 300, cacheReadTokens: 1000, cacheWriteTokens: 150 },
    ],
    [
      'more cached tokens than prompt tokens, without going negative',
      { prompt_tokens: 40, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 1024 } },
      { inputTokens: 0, outputTokens: 3, cacheReadTokens: 1024 },
    ],
    [
      'a count sent as a string, by dropping it',
      { prompt_tokens: '11', completion_tokens: 3 },
      { outputTokens: 3 },
    ],
    ['no usage at all', undefined, undefined],
  ])('reports usage for %s', async (_label, usage, expected) => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer({ ...chatAnswer(spec), usage }),
    });

    const result = await provider.generate(request());

    expect(result.usage).toEqual(expected);
  });

  it.each([
    ['a null body', null],
    ['an empty choices list', { choices: [] }],
    ['a null choice', { choices: [null] }],
  ])('rejects %s as no choices', async (_label, body) => {
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch: answer(body) });

    await expect(provider.generate(request())).rejects.toThrow(
      new Error('openai returned no choices'),
    );
  });

  it.each([
    ['null content', chatAnswer(null), 'null'],
    ['no message', { choices: [{ finish_reason: 'stop' }] }, 'undefined'],
  ])('rejects a choice with %s', async (_label, body, shape) => {
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch: answer(body) });

    await expect(provider.generate(request())).rejects.toThrow(
      `openai returned no message content (it sent ${shape})`,
    );
  });

  it('rejects distinctly when the model hits its token budget mid-answer', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      maxTokens: 64,
      fetch: answer(chatAnswer('{"tone":"neu', { finish_reason: 'length' })),
    });

    await expect(provider.generate(request())).rejects.toThrow(/maxTokens budget \(64\)/);
  });

  it('rejects distinctly when a content filter holds the answer back', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(null, { finish_reason: 'content_filter' })),
    });

    await expect(provider.generate(request())).rejects.toThrow(/content_filter/);
  });

  it('rejects a refusal without repeating its words', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(null, { refusal: 'Not for SHOPPER-SEARCH-TERM.' })),
    });

    const error = await provider.generate(request()).catch((caught: unknown) => caught);

    expect(error).toEqual(
      Object.assign(new Error('openai refused to answer (message.refusal)'), {
        usage: { inputTokens: 11, outputTokens: 3 },
      }),
    );
    expect(inspect(error, { depth: 10 })).not.toContain('SHOPPER');
  });

  it('says the content was not JSON without quoting it, not even through the cause', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer('{"headline": "x", "items": [SHOPPER-SEARCH-TERM]}')),
    });

    const error = await provider.generate(request()).catch((caught: unknown) => caught);

    expect(String(error)).toMatch(/openai returned message content that is not JSON/);
    expect(inspect(error)).not.toContain('SHOPPER');
  });

  it('says a 200 body was not JSON without quoting it', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answerText('data: {"choices": "SHOPPER-SEARCH-TERM"}', 200),
    });

    const error = await provider.generate(request()).catch((caught: unknown) => caught);

    expect(String(error)).toMatch(/openai returned a body that is not JSON/);
    expect(inspect(error)).not.toContain('SHOPPER');
  });

  it.each([
    ['a wrapper around something that is not a spec', { spec: { headline: 'only this' } }],
    ['more than one key to choose from', { spec, extra: spec }],
  ])('does not guess when the model sends %s', async (_label, content) => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(content)),
    });

    await expect(provider.generate(request())).rejects.toThrow(/does not fit the schema/);
  });

  it('counts the keys of JSON that does not fit, but never names them, even when a strict schema does', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer({ ...spec, 'Runners for SHOPPER-SEARCH-TERM': 1 })),
    });

    const error = await provider
      .generate({ ...request(), schema: generatedSpecSchema.strict() })
      .catch((caught: unknown) => caught);

    expect(String(error)).toMatch(/does not fit the schema\. It sent an object with 6 keys\./);
    expect(inspect(error, { depth: 10 })).not.toContain('SHOPPER');
  });
});

describe('when the vendor answers with an error', () => {
  it('names the status and leaves the error body out', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(
        { error: { message: 'user said: SHOPPER-SEARCH-TERM', type: 'invalid_request_error' } },
        400,
      ),
    });

    const error = await provider.generate(request()).catch((caught: unknown) => caught);

    expect(error).toEqual(Object.assign(new Error('openai responded 400'), { status: 400 }));
    expect(inspect(error, { depth: 10 })).not.toContain('SHOPPER');
  });
});

describe('when the call never reaches the vendor', () => {
  it('names the transport fault and drops the fetch error, which can quote a redirect', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: async () => {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new TypeError('Invalid URL'), {
            code: 'ERR_INVALID_URL',
            input: 'http://[SHOPPER-SEARCH-TERM',
          }),
        });
      },
    });

    const error = await provider.generate(request()).catch((caught: unknown) => caught);

    expect(String(error)).toBe('Error: openai did not answer: ERR_INVALID_URL');
    expect(inspect(error, { depth: 10 })).not.toContain('SHOPPER');
  });

  it('names a timeout of its own fetch in words, not by its legacy number', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      },
    });

    await expect(provider.generate(request())).rejects.toThrow(
      'openai did not answer: The operation was aborted due to timeout',
    );
  });

  it("lets the caller's own abort through unchanged", async () => {
    const controller = new AbortController();
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted by caller'))),
        ),
    });

    const pending = provider.generate(request(controller.signal));
    controller.abort();

    await expect(pending).rejects.toThrow(
      expect.objectContaining({ message: 'aborted by caller' }),
    );
  });
});

describe('the options', () => {
  it('types model as a required string', () => {
    expectTypeOf<OpenAIProviderOptions['model']>().toEqualTypeOf<string>();
  });

  it.each([
    [undefined, 'undefined'],
    ['  ', '"  "'],
  ])('refuses a model of %j', (model, shown) => {
    expect(() => createOpenAIProvider({ apiKey: 'k', model } as OpenAIProviderOptions)).toThrow(
      new TypeError(`model must be a non-empty string, received ${shown}`),
    );
  });

  it.each([
    [Number.NaN, 'NaN (a common cause is Number() on an environment variable that is not set)'],
    [0, '0'],
    [-1, '-1'],
    [1.5, '1.5'],
    [Number.POSITIVE_INFINITY, 'Infinity'],
    ['1024', '"1024"'],
  ])('refuses a maxTokens of %j', (maxTokens, shown) => {
    expect(() =>
      createOpenAIProvider({ apiKey: 'k', model: MODEL, maxTokens: maxTokens as number }),
    ).toThrow(new RangeError(`maxTokens must be a whole number of at least 1, received ${shown}`));
  });

  // The Headers error would quote the value, so the message is checked whole.
  it.each([
    ['a key with a line break', { apiKey: 'sk-SECRET\n-123' }],
    ['a key with a pasted curly quote', { apiKey: 'sk-SECRET\u2019' }],
    ['an extra header with a line break', { headers: { 'X-Token': 'tok-SECRET\r\nX-Evil: 1' } }],
  ])('refuses %s without putting it in the error', (_label, change) => {
    expect(() => createOpenAIProvider({ apiKey: 'k', model: MODEL, ...change })).toThrow(
      new TypeError(
        "apiKey or headers can't be sent as an HTTP header. Look for a line break, a NUL, a character outside Latin-1 or a bad header name.",
      ),
    );
  });

  it('refuses a baseUrl with a user name and password, without putting them in the error', () => {
    expect(() =>
      createOpenAIProvider({
        apiKey: 'k',
        model: MODEL,
        baseUrl: 'https://proxyuser:PROXY-SECRET@gateway.example.com/v1',
      }),
    ).toThrow(new TypeError('baseUrl must not hold a user name or password'));
  });

  // The last one doesn't parse, and fetch's error would quote it, password and all.
  it.each([
    'localhost:11434/v1',
    '/v1',
    'ftp://example.com/v1',
    'https://proxyuser:PROXY-SECRET@gateway.example.com:undefined/v1',
  ])('refuses a baseUrl of %s', (baseUrl) => {
    expect(() => createOpenAIProvider({ apiKey: 'k', model: MODEL, baseUrl })).toThrow(
      new TypeError('baseUrl must be an absolute http or https URL'),
    );
  });
});

describe('structured status and billed token usage on rejected replies', () => {
  it('attaches the numeric HTTP status to non-OK and non-JSON errors without leaking the body', async () => {
    const rateLimited = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer({ error: { message: 'SHOPPER-SEARCH-TERM' } }, 429),
    });
    const httpError = (await rateLimited
      .generate(request())
      .catch((caught: unknown) => caught)) as OpenAIProviderError;

    expect(httpError.status).toBe(429);
    expect(inspect(httpError, { depth: 10 })).not.toContain('SHOPPER');

    const nonJson = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answerText('SHOPPER-SEARCH-TERM', 200),
    });
    const parseError = (await nonJson
      .generate(request())
      .catch((caught: unknown) => caught)) as OpenAIProviderError;

    expect(parseError.status).toBe(200);
    expect(inspect(parseError, { depth: 10 })).not.toContain('SHOPPER');
  });

  const BILLED = {
    prompt_tokens: 1500,
    completion_tokens: 240,
    prompt_tokens_details: { cached_tokens: 1000, cache_write_tokens: 100 },
  };
  const EXPECTED_USAGE = {
    inputTokens: 400,
    outputTokens: 240,
    cacheReadTokens: 1000,
    cacheWriteTokens: 100,
  };

  it.each([
    ['an empty choices list', { choices: [], usage: BILLED }],
    [
      'a length cutoff',
      { ...chatAnswer('{"tone":"neu', { finish_reason: 'length' }), usage: BILLED },
    ],
    [
      'a content filter hold',
      { ...chatAnswer(null, { finish_reason: 'content_filter' }), usage: BILLED },
    ],
    [
      'a model refusal',
      { ...chatAnswer(null, { refusal: 'Not for SHOPPER-SEARCH-TERM.' }), usage: BILLED },
    ],
    ['missing message content', { ...chatAnswer(null), usage: BILLED }],
    ['non-JSON message content', { ...chatAnswer('not json SHOPPER-SEARCH-TERM'), usage: BILLED }],
    [
      'JSON that misses the schema',
      { ...chatAnswer({ 'SHOPPER-SEARCH-TERM': 1, extra: 2 }), usage: BILLED },
    ],
  ])('preserves billed usage on %s and forwards it to core onEvent', async (_label, body) => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(body),
    });

    const events: GenerationEvent[] = [];
    const generator = createComponentGenerator({
      provider,
      cache: createNullSpecCache(),
      onEvent: (event) => events.push(event),
    });

    const rendered = await generator.generate({
      user: { id: 'shopper-1' },
      context: { surface: 'pdp' },
      candidates: [{ sku: 'RJ-00001', title: 'Shoe', category: 'Trail', price: 100 }],
    });

    expect(rendered.source).toBe('fallback');
    expect(rendered.degradedReason).toBe('provider-error');
    expect(events[0]?.usage).toEqual(EXPECTED_USAGE);
    expect(inspect(events[0]?.error, { depth: 10 })).not.toContain('SHOPPER');
  });
});
