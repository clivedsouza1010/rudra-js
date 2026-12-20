import { inspect } from 'node:util';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { generatedSpecSchema, type GeneratedSpec } from '@rudra-js/core';
import { createOpenAIProvider, type OpenAIProviderOptions } from './openai-provider.js';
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

const chatAnswer = (
  content: unknown,
  extra: { finish_reason?: string; refusal?: string | null; usage?: unknown } = {},
) => ({
  choices: [
    {
      index: 0,
      finish_reason: extra.finish_reason ?? 'stop',
      message: {
        role: 'assistant',
        content:
          typeof content === 'string' || content === null ? content : JSON.stringify(content),
        refusal: extra.refusal ?? null,
      },
    },
  ],
  usage: extra.usage ?? { prompt_tokens: 11, completion_tokens: 3 },
});

const request = (signal = new AbortController().signal) => ({
  system: 'SYSTEM',
  user: 'USER',
  schema: generatedSpecSchema,
  signal,
});

const callOf = (fetch: typeof globalThis.fetch) =>
  (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;

const sentBodyOf = (fetch: typeof globalThis.fetch) =>
  JSON.parse(String(callOf(fetch)[1].body)) as {
    model: string;
    messages: { role: string; content: string }[];
    response_format: {
      type: string;
      json_schema?: { name: string; strict: boolean; schema: unknown };
    };
    max_completion_tokens?: number;
    max_tokens?: number;
    reasoning_effort?: string;
    store?: boolean;
  };

const headersOf = (fetch: typeof globalThis.fetch) => new Headers(callOf(fetch)[1].headers);

describe('the OpenAI adapter', () => {
  it('returns the spec the model produced', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(spec)),
    });

    await expect(provider.generate(request())).resolves.toMatchObject({ spec });
  });

  it('posts to the Chat Completions path with the key as a bearer token', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({ apiKey: 'sk-test', model: MODEL, fetch });

    await provider.generate(request());

    expect(callOf(fetch)[0]).toBe('https://api.openai.com/v1/chat/completions');
    expect(callOf(fetch)[1].method).toBe('POST');
    expect(headersOf(fetch).get('authorization')).toBe('Bearer sk-test');
    expect(headersOf(fetch).get('content-type')).toBe('application/json');
  });

  it('sends the system prompt, then the user prompt', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());

    expect(sentBodyOf(fetch).messages).toEqual([
      { role: 'system', content: 'SYSTEM' },
      { role: 'user', content: 'USER' },
    ]);
  });

  it('asks for strict JSON in the schema core defines, rewritten for strict mode', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());

    expect(sentBodyOf(fetch).response_format).toEqual({
      type: 'json_schema',
      json_schema: {
        name: 'component_spec',
        strict: true,
        schema: strictJsonSchema(generatedSpecSchema),
      },
    });
  });

  it('asks the server not to store the request, since it can carry shopper data', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());

    expect(sentBodyOf(fetch).store).toBe(false);
  });

  it('reports what the call cost, with cached tokens counted apart from input', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(
        chatAnswer(spec, {
          usage: {
            prompt_tokens: 1200,
            completion_tokens: 300,
            prompt_tokens_details: { cached_tokens: 1024 },
          },
        }),
      ),
    });

    const result = await provider.generate(request());

    expect(result.usage).toEqual({ inputTokens: 176, outputTokens: 300, cacheReadTokens: 1024 });
  });

  it('counts cache writes apart from input too', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(
        chatAnswer(spec, {
          usage: {
            prompt_tokens: 1200,
            completion_tokens: 300,
            prompt_tokens_details: { cached_tokens: 1000, cache_write_tokens: 150 },
          },
        }),
      ),
    });

    const result = await provider.generate(request());

    expect(result.usage).toEqual({
      inputTokens: 50,
      outputTokens: 300,
      cacheReadTokens: 1000,
      cacheWriteTokens: 150,
    });
  });

  it('never reports negative input when a server counts cached tokens outside the prompt', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(
        chatAnswer(spec, {
          usage: {
            prompt_tokens: 40,
            completion_tokens: 3,
            prompt_tokens_details: { cached_tokens: 1024 },
          },
        }),
      ),
    });

    const result = await provider.generate(request());

    expect(result.usage?.inputTokens).toBe(0);
  });

  it('reads a null cache detail as no cache detail', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer({
        ...chatAnswer(spec),
        usage: { prompt_tokens: 11, completion_tokens: 3, prompt_tokens_details: null },
      }),
    });

    const result = await provider.generate(request());

    expect(result.usage).toEqual({ inputTokens: 11, outputTokens: 3 });
  });

  it('reports input as sent when the server gives no cache detail', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(spec, { usage: { prompt_tokens: 11, completion_tokens: 3 } })),
    });

    const result = await provider.generate(request());

    expect(result.usage).toEqual({ inputTokens: 11, outputTokens: 3 });
  });

  it('drops a token count that arrived as a string and keeps the rest', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(spec, { usage: { prompt_tokens: '11', completion_tokens: 3 } })),
    });

    const result = await provider.generate(request());

    expect(result.usage).toEqual({ outputTokens: 3 });
  });

  it('returns no usage when the server sends none', async () => {
    const reply = chatAnswer(spec);
    delete (reply as { usage?: unknown }).usage;
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch: answer(reply) });

    const result = await provider.generate(request());

    expect(result).not.toHaveProperty('usage');
  });

  it('rejects when the vendor errors, rather than returning a broken spec', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer({ error: { message: 'overloaded' } }, 503),
    });

    await expect(provider.generate(request())).rejects.toThrow(/503/);
  });

  it('keeps the status code even when the error body fails to read', async () => {
    const fetch = vi.fn(async () => ({
      ok: false,
      status: 503,
      text: () => Promise.reject(new Error('stream reset')),
    })) as unknown as typeof globalThis.fetch;

    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch });

    await expect(provider.generate(request())).rejects.toThrow(/503/);
  });

  it('rejects when the body is null rather than reading a field off it', async () => {
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch: answer(null) });

    await expect(provider.generate(request())).rejects.toThrow(/null, not an object/);
  });

  it('rejects when the answer has no choices', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer({ choices: [] }),
    });

    await expect(provider.generate(request())).rejects.toThrow(/openai returned no choices/);
  });

  it('names the vendor, not its own internals, when a choice is not an object', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer({ choices: ['oops'] }),
    });

    await expect(provider.generate(request())).rejects.toThrow(/openai returned no choices/);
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

  it('rejects distinctly when the model refuses', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(null, { refusal: 'I cannot help with that.' })),
    });

    await expect(provider.generate(request())).rejects.toThrow(/refused/);
  });

  it('keeps the words of a refusal out of the error', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(null, { refusal: 'Not for SHOPPER-SEARCH-TERM.' })),
    });

    await expect(provider.generate(request())).rejects.not.toThrow(/SHOPPER-SEARCH-TERM/);
  });

  it('rejects distinctly when a content filter holds the answer back', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(null, { finish_reason: 'content_filter' })),
    });

    await expect(provider.generate(request())).rejects.toThrow(/content_filter/);
  });

  it('rejects when the message has no content', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer(null)),
    });

    await expect(provider.generate(request())).rejects.toThrow(
      /no message content \(it sent null\)/,
    );
  });

  it('rejects when the choice has no message at all', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer({ choices: [{ index: 0, finish_reason: 'stop' }] }),
    });

    await expect(provider.generate(request())).rejects.toThrow(
      /no message content \(it sent undefined\)/,
    );
  });

  it('says the content was not JSON without quoting it, not even through the cause', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer('{"headline": "x", "items": [SHOPPER-SEARCH-TERM]}')),
    });

    const error = await provider.generate(request()).catch((caught: unknown) => caught);

    expect(String(error)).toMatch(/not JSON \(49 characters\)/);
    expect(inspect(error)).not.toContain('SHOPPER');
  });

  it('says a 200 body was not JSON without quoting it', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answerText('data: {"choices": "SHOPPER-SEARCH-TERM"}', 200),
    });

    const error = await provider.generate(request()).catch((caught: unknown) => caught);

    expect(String(error)).toMatch(
      /openai returned a body that is not JSON \(status 200, 40 characters\)/,
    );
    expect(inspect(error)).not.toContain('SHOPPER');
  });

  it('takes the spec when the model wraps it in a single key', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer({ spec })),
    });

    await expect(provider.generate(request())).resolves.toMatchObject({ spec });
  });

  it('does not guess when the wrapper holds something that is not a spec', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer({ spec: { headline: 'only this' } })),
    });

    await expect(provider.generate(request())).rejects.toThrow(/does not fit the schema/);
  });

  it('does not guess when there is more than one key to choose from', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(chatAnswer({ spec, extra: spec })),
    });

    await expect(provider.generate(request())).rejects.toThrow(/does not fit the schema/);
  });

  it('names the shape the model sent, not what was in it, keys included', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      responseFormat: 'json_object',
      fetch: answer(chatAnswer({ 'Runners for SHOPPER-SEARCH-TERM': 1, blocks: 'none' })),
    });

    const failure = provider.generate(request());

    await expect(failure).rejects.toThrow(/It sent an object with 2 keys\./);
    await expect(failure).rejects.not.toThrow(/SHOPPER-SEARCH-TERM/);
  });

  it('keeps an unknown key out of the error, even when a strict schema names it', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      responseFormat: 'json_object',
      fetch: answer(chatAnswer({ ...spec, 'Runners for SHOPPER-SEARCH-TERM': 1 })),
    });

    const error = await provider
      .generate({ ...request(), schema: generatedSpecSchema.strict() })
      .catch((caught: unknown) => caught);

    expect(String(error)).toMatch(/does not fit the schema/);
    expect(inspect(error, { depth: 10 })).not.toContain('SHOPPER');
  });

  it('stops when the caller aborts', async () => {
    const controller = new AbortController();
    const fetch = vi.fn(
      async (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    ) as unknown as typeof globalThis.fetch;

    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch });
    const pending = provider.generate(request(controller.signal));
    controller.abort();

    await expect(pending).rejects.toThrow(/abort/i);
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

describe('the options', () => {
  it('refuses to start without a model, since there is no default to fall back on', () => {
    expect(() => createOpenAIProvider({ apiKey: 'k' } as unknown as OpenAIProviderOptions)).toThrow(
      new TypeError('model must be a non-empty string, received undefined'),
    );
  });

  it('types model as a required string', () => {
    expectTypeOf<OpenAIProviderOptions['model']>().toEqualTypeOf<string>();
  });

  it('names the blank model it refused', () => {
    expect(() => createOpenAIProvider({ apiKey: 'k', model: '  ' })).toThrow(
      'model must be a non-empty string, received "  "',
    );
  });

  it.each([Number.NaN, 0, -1, 1.5, Number.POSITIVE_INFINITY])(
    'refuses a maxTokens of %s',
    (maxTokens) => {
      expect(() => createOpenAIProvider({ apiKey: 'k', model: MODEL, maxTokens })).toThrow(
        RangeError,
      );
    },
  );

  it('names the maxTokens it refused', () => {
    expect(() => createOpenAIProvider({ apiKey: 'k', model: MODEL, maxTokens: 0 })).toThrow(
      new RangeError('maxTokens must be a whole number of at least 1, received 0'),
    );
  });

  it('shows a numeric string maxTokens in quotes so the cause is visible', () => {
    expect(() =>
      createOpenAIProvider({
        apiKey: 'k',
        model: MODEL,
        maxTokens: '1024' as unknown as number,
      }),
    ).toThrow(/received "1024"/);
  });

  it('refuses a key with a line break, without putting the key in the error', () => {
    const create = () =>
      createOpenAIProvider({ apiKey: 'sk-SECRET\n-123', model: MODEL, fetch: answer({}) });

    expect(create).toThrow(
      new TypeError(
        "apiKey can't be sent as an HTTP header. Look for a line break, a NUL, a character outside Latin-1 or a bad header name.",
      ),
    );
    expect(() => create()).not.toThrow(/SECRET/);
  });

  it('refuses a key with a character a header cannot carry, like a pasted curly quote', () => {
    expect(() =>
      createOpenAIProvider({ apiKey: 'sk-SECRET\u2019', model: MODEL, fetch: answer({}) }),
    ).toThrow(/^apiKey can't be sent as an HTTP header\. .*outside Latin-1/);
  });

  it('names the extra header it could not send, without its value', () => {
    expect(() =>
      createOpenAIProvider({
        apiKey: 'k',
        model: MODEL,
        headers: { 'X-Token': 'tok-SECRET\r\nX-Evil: 1' },
      }),
    ).toThrow(
      `headers["X-Token"] can't be sent as an HTTP header. Look for a line break, a NUL, a character outside Latin-1 or a bad header name.`,
    );
  });

  it('says an unset environment variable is the likely cause of a NaN maxTokens', () => {
    expect(() =>
      createOpenAIProvider({ apiKey: 'k', model: MODEL, maxTokens: Number(undefined) }),
    ).toThrow(/environment variable that is not set/);
  });

  it('names the responseFormat it refused', () => {
    expect(() =>
      createOpenAIProvider({
        apiKey: 'k',
        model: MODEL,
        responseFormat: 'json' as unknown as 'json_object',
      }),
    ).toThrow(`responseFormat must be 'json_schema' or 'json_object', received "json"`);
  });

  it('sends the model it was given, with 8192 max_completion_tokens by default', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());

    expect(sentBodyOf(fetch)).toMatchObject({ model: MODEL, max_completion_tokens: 8192 });
    expect(sentBodyOf(fetch)).not.toHaveProperty('max_tokens');
  });

  it('accepts a maxTokens of 1 and sends it', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, maxTokens: 1, fetch });

    await provider.generate(request());

    expect(sentBodyOf(fetch).max_completion_tokens).toBe(1);
  });

  it('sends no reasoning effort unless asked, since models disagree on which values they take', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());

    expect(sentBodyOf(fetch)).not.toHaveProperty('reasoning_effort');
  });

  it('sends the reasoning effort it was given', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      reasoningEffort: 'low',
      fetch,
    });

    await provider.generate(request());

    expect(sentBodyOf(fetch).reasoning_effort).toBe('low');
  });

  it("sends 'none' when asked, rather than treating it as unset", async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      reasoningEffort: 'none',
      fetch,
    });

    await provider.generate(request());

    expect(sentBodyOf(fetch).reasoning_effort).toBe('none');
  });

  it('sends the store setting it was given', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, store: true, fetch });

    await provider.generate(request());

    expect(sentBodyOf(fetch).store).toBe(true);
  });

  it('sends no store field when the caller passes null, for servers that reject it', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, store: null, fetch });

    await provider.generate(request());

    expect(sentBodyOf(fetch)).not.toHaveProperty('store');
  });
});

describe('json_object mode, for servers without schema support', () => {
  it('asks for a JSON object and adds the schema to the one system message', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      responseFormat: 'json_object',
      fetch,
    });

    await provider.generate(request());

    const body = sentBodyOf(fetch);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages.map((message) => message.role)).toEqual(['system', 'user']);
    expect(body.messages[0]!.content.startsWith('SYSTEM\n\n')).toBe(true);
    expect(body.messages[0]!.content).toContain('JSON');
    expect(body.messages[0]!.content).toContain(
      JSON.stringify(strictJsonSchema(generatedSpecSchema)),
    );
  });

  it('still checks the answer against the schema', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      responseFormat: 'json_object',
      fetch: answer(chatAnswer({ headline: 'loose' })),
    });

    await expect(provider.generate(request())).rejects.toThrow(/does not fit the schema/);
  });
});

describe('what reaches the caller on a failure', () => {
  it('keeps the error type, code and param but not the message', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(
        {
          error: {
            message: 'user said: SHOPPER-SEARCH-TERM',
            type: 'invalid_request_error',
            param: 'reasoning_effort',
            code: 'unsupported_parameter',
          },
        },
        400,
      ),
    });

    const failure = provider.generate(request());

    await expect(failure).rejects.toThrow(
      'openai responded 400 (invalid_request_error, unsupported_parameter, reasoning_effort)',
    );
    await expect(failure).rejects.not.toThrow(/SHOPPER-SEARCH-TERM/);
  });

  it('leaves out a null field and a code that only repeats the status', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer({ error: { code: 400, message: 'bad', type: null } }, 400),
    });

    await expect(provider.generate(request())).rejects.toThrow(/^openai responded 400$/);
  });

  it('names an error that arrives with a 200 in place of a completion', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer({ error: { code: 502, message: 'Upstream said SHOPPER-SEARCH-TERM' } }),
    });

    const failure = provider.generate(request());

    await expect(failure).rejects.toThrow(
      'openai answered with an error instead of a completion (502)',
    );
    await expect(failure).rejects.not.toThrow(/SHOPPER-SEARCH-TERM/);
  });

  it('still names the status when the body is not JSON at all', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answerText('<html>502</html>', 502),
    });

    await expect(provider.generate(request())).rejects.toThrow(/^openai responded 502$/);
  });
});

describe('the base URL', () => {
  it('trims every trailing slash, not just one', async () => {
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

  it('refuses a user name and password, without putting them in the error', () => {
    const create = () =>
      createOpenAIProvider({
        apiKey: 'k',
        model: MODEL,
        baseUrl: 'https://proxyuser:PROXY-SECRET@gateway.example.com/v1',
      });

    expect(create).toThrow(new TypeError('baseUrl must not hold a user name or password'));
    expect(() => create()).not.toThrow(/PROXY-SECRET/);
  });

  it.each([
    'https://gateway.example.com/v1?key=abc',
    'https://gateway.example.com/v1#x',
    'https://gateway.example.com/v1?',
  ])('refuses %s, since /chat/completions would land after the query or fragment', (baseUrl) => {
    expect(() => createOpenAIProvider({ apiKey: 'k', model: MODEL, baseUrl })).toThrow(
      /baseUrl must not have a query or fragment/,
    );
  });

  it.each(['localhost:11434/v1', '/v1', 'ftp://example.com/v1'])('refuses %s', (baseUrl) => {
    expect(() => createOpenAIProvider({ apiKey: 'k', model: MODEL, baseUrl })).toThrow(
      new TypeError('baseUrl must be an absolute http or https URL'),
    );
  });
});

describe('extra headers', () => {
  it('sends them along with the defaults', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      headers: { 'OpenAI-Project': 'proj_1' },
      fetch,
    });

    await provider.generate(request());

    expect(headersOf(fetch).get('openai-project')).toBe('proj_1');
    expect(headersOf(fetch).get('authorization')).toBe('Bearer k');
  });

  it('hands each call its own plain copy, so a custom fetch can spread or change it', async () => {
    const seen: Record<string, string>[] = [];
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      seen.push({ ...headers });
      headers['x-request-id'] = `req-${seen.length}`;
      return new Response(JSON.stringify(chatAnswer(spec)), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const provider = createOpenAIProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());
    await provider.generate(request());

    expect(seen[0]).toEqual({ 'content-type': 'application/json', authorization: 'Bearer k' });
    expect(seen[1]).toEqual(seen[0]);
  });

  it('replaces a default of the same name, whatever its case', async () => {
    const fetch = answer(chatAnswer(spec));
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      headers: { Authorization: 'Bearer from-a-token-service' },
      fetch,
    });

    await provider.generate(request());

    expect(headersOf(fetch).get('authorization')).toBe('Bearer from-a-token-service');
  });
});

describe('when the call never reaches the vendor', () => {
  it('names the transport fault instead of reporting a bare fetch failure', async () => {
    const provider = createOpenAIProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: async () => {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
        });
      },
    });

    await expect(provider.generate(request())).rejects.toThrow(/did not answer: ECONNREFUSED/);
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
