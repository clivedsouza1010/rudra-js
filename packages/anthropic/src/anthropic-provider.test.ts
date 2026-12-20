import { inspect } from 'node:util';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod';
import { generatedSpecSchema, type GeneratedSpec } from '@rudra-js/core';
import { createAnthropicProvider, type AnthropicProviderOptions } from './anthropic-provider.js';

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

const MODEL = 'claude-sonnet-5';

const answer = (body: unknown, status = 200): typeof globalThis.fetch =>
  vi.fn(
    async () => new Response(JSON.stringify(body), { status }),
  ) as unknown as typeof globalThis.fetch;

const answerText = (body: string, status: number): typeof globalThis.fetch =>
  vi.fn(async () => new Response(body, { status })) as unknown as typeof globalThis.fetch;

const toolAnswer = (input: unknown, usage?: Record<string, unknown>) => ({
  content: [{ type: 'tool_use', name: 'emit_component_spec', input }],
  usage: usage ?? { input_tokens: 11, output_tokens: 3 },
});

const request = (signal = new AbortController().signal) => ({
  system: 'SYSTEM',
  user: 'USER',
  schema: generatedSpecSchema,
  signal,
});

const sentBodyOf = (fetch: typeof globalThis.fetch) =>
  JSON.parse(
    String(
      (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]![1].body,
    ),
  ) as {
    system: { text?: string; cache_control?: unknown }[];
    tools: { input_schema: { type?: string; required?: string[] } }[];
    tool_choice?: unknown;
    thinking?: { type: string };
    max_tokens?: number;
  };

describe('the Anthropic adapter', () => {
  it('returns the spec the model produced', async () => {
    const provider = createAnthropicProvider({
      apiKey: 'k',
      model: MODEL,
      fetch: answer(toolAnswer(spec)),
    });

    await expect(provider.generate(request())).resolves.toMatchObject({ spec });
  });

  it('reports what the call cost', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer(toolAnswer(spec, { input_tokens: 11, output_tokens: 3 })),
    });

    await expect(provider.generate(request())).resolves.toMatchObject({
      usage: { inputTokens: 11, outputTokens: 3 },
    });
  });

  it('maps all four usage fields to the names core reads, each a different number', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer(
        toolAnswer(spec, {
          input_tokens: 1537,
          output_tokens: 577,
          cache_read_input_tokens: 3223,
          cache_creation_input_tokens: 1024,
        }),
      ),
    });

    const result = await provider.generate(request());

    expect(result.usage).toEqual({
      inputTokens: 1537,
      outputTokens: 577,
      cacheReadTokens: 3223,
      cacheWriteTokens: 1024,
    });
  });

  it('drops a token count that arrived as a string and keeps the rest', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer(
        toolAnswer(spec, {
          input_tokens: '11',
          output_tokens: 577,
          cache_read_input_tokens: 3223,
          cache_creation_input_tokens: 1024,
        }),
      ),
    });

    const result = await provider.generate(request());

    expect(result.usage).toEqual({
      outputTokens: 577,
      cacheReadTokens: 3223,
      cacheWriteTokens: 1024,
    });
  });

  it('asks for the schema core defines, not a copy of it', async () => {
    const fetch = answer(toolAnswer(spec));
    const provider = createAnthropicProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());

    const sent = sentBodyOf(fetch);

    expect(sent.tools[0]!.input_schema).toEqual(
      z.toJSONSchema(generatedSpecSchema, { io: 'input' }),
    );
    expect(sent.tools[0]!.input_schema).toMatchObject({ type: 'object' });
    expect(sent.tools[0]!.input_schema.required).toEqual(
      expect.arrayContaining(['tone', 'headline', 'blocks']),
    );
  });

  it('marks the system prompt as the cached prefix', async () => {
    const fetch = answer(toolAnswer(spec));
    const provider = createAnthropicProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());

    expect(sentBodyOf(fetch).system[0]?.cache_control).toEqual({ type: 'ephemeral' });
  });

  it('asks for the tool call instead of forcing it', async () => {
    const fetch = answer(toolAnswer(spec));
    const provider = createAnthropicProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());

    const sent = sentBodyOf(fetch);
    expect(sent.tool_choice).toEqual({ type: 'auto', disable_parallel_tool_use: true });
    expect(sent.system[1]?.text).toContain('emit_component_spec');
  });

  it('rejects when the vendor errors, rather than returning a broken spec', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer({ error: { message: 'overloaded' } }, 529),
    });

    await expect(provider.generate(request())).rejects.toThrow(/529/);
  });

  it('keeps the status code even when the error body fails to read', async () => {
    const fetch = vi.fn(async () => ({
      ok: false,
      status: 529,
      text: () => Promise.reject(new Error('stream reset')),
    })) as unknown as typeof globalThis.fetch;

    const provider = createAnthropicProvider({ apiKey: 'k', model: MODEL, fetch });

    await expect(provider.generate(request())).rejects.toThrow(/529/);
  });

  it('rejects when the body is null rather than reading a field off it', async () => {
    const provider = createAnthropicProvider({ apiKey: 'k', model: MODEL, fetch: answer(null) });

    await expect(provider.generate(request())).rejects.toThrow(/null, not an object/);
  });

  it('rejects when the answer carries no tool use', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer({ content: [{ type: 'text', text: 'sorry' }] }),
    });

    await expect(provider.generate(request())).rejects.toThrow(/tool/i);
  });

  it('names the vendor, not its own internals, when content is not an array', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer({ content: 'not-an-array' }),
    });

    await expect(provider.generate(request())).rejects.toThrow(/tool/i);
  });

  it('names the vendor, not its own internals, when a content block is not an object', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer({ content: [null] }),
    });

    await expect(provider.generate(request())).rejects.toThrow(/tool/i);
  });

  it('rejects distinctly when the model hits its max_tokens budget mid-answer', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer({
        content: [{ type: 'text', text: 'thinking out loud...' }],
        stop_reason: 'max_tokens',
      }),
    });

    await expect(provider.generate(request())).rejects.toThrow(/max_tokens/i);
  });

  it('takes the spec when the model wraps it in a single key', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer(toolAnswer({ body: spec })),
    });

    await expect(provider.generate(request())).resolves.toMatchObject({ spec });
  });

  it('does not guess when the wrapper holds something that is not a spec', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer(toolAnswer({ body: { tone: 'chatty' } })),
    });

    await expect(provider.generate(request())).rejects.toThrow(/does not fit the schema/i);
  });

  it('does not guess when there is more than one key to choose from', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer(toolAnswer({ body: spec, other: spec })),
    });

    await expect(provider.generate(request())).rejects.toThrow(/does not fit the schema/i);
  });

  it('names the shape the model sent, not what was in it, keys included', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer(toolAnswer({ 'Runners for SHOPPER-SEARCH-TERM': 1, blocks: 'none' })),
    });

    const error = await provider.generate(request()).catch((caught: unknown) => caught);

    expect(String(error)).toMatch(/It sent an object with 2 keys\./);
    expect(inspect(error)).not.toContain('SHOPPER');
  });

  it('says key, not keys, when the model sent one', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer(toolAnswer({ 'SHOPPER-SEARCH-TERM': { tone: 'chatty' } })),
    });

    const error = await provider.generate(request()).catch((caught: unknown) => caught);

    expect(String(error)).toMatch(/It sent an object with 1 key\./);
    expect(inspect(error)).not.toContain('SHOPPER');
  });

  it('names the vendor when the tool use carries no input at all', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer({ content: [{ type: 'tool_use', name: 'emit_component_spec' }] }),
    });

    await expect(provider.generate(request())).rejects.toThrow(/does not fit the schema/i);
  });

  it('rejects distinctly when the model refuses', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer({ content: [], stop_reason: 'refusal' }),
    });

    await expect(provider.generate(request())).rejects.toThrow(/refusal/i);
  });

  it('stops when the caller aborts', async () => {
    const controller = new AbortController();
    const fetch = vi.fn(
      async (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    ) as unknown as typeof globalThis.fetch;

    const provider = createAnthropicProvider({ apiKey: 'k', model: MODEL, fetch });
    const pending = provider.generate(request(controller.signal));
    controller.abort();

    await expect(pending).rejects.toThrow(/abort/i);
  });

  it('does not call out when the caller has already given up', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = vi.fn(
      async () => new Response(JSON.stringify(toolAnswer(spec))),
    ) as unknown as typeof globalThis.fetch;

    const provider = createAnthropicProvider({ apiKey: 'k', model: MODEL, fetch });

    await expect(provider.generate(request(controller.signal))).rejects.toThrow(/abort/i);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('names itself and its model, because both are recorded on every spec', async () => {
    const provider = createAnthropicProvider({
      apiKey: 'k',
      model: 'claude-opus-5',
      fetch: answer(toolAnswer(spec)),
    });

    expect(provider.name).toBe('anthropic');
    expect(provider.model).toBe('claude-opus-5');
  });

  it('refuses to start without a model, since there is no default to fall back on', () => {
    expect(() => createAnthropicProvider({ apiKey: 'k' } as AnthropicProviderOptions)).toThrow(
      new TypeError('model must be a non-empty string, received undefined'),
    );
  });

  it('types model as a required string', () => {
    expectTypeOf<AnthropicProviderOptions['model']>().toEqualTypeOf<string>();
  });

  it.each(['', '   '])('refuses a model of %j', (model) => {
    expect(() => createAnthropicProvider({ apiKey: 'k', model })).toThrow(TypeError);
  });

  it('names the blank model it refused', () => {
    expect(() => createAnthropicProvider({ apiKey: 'k', model: '' })).toThrow(
      new TypeError('model must be a non-empty string, received ""'),
    );
  });

  it.each([Number.NaN, 0, -1, 1.5, Number.POSITIVE_INFINITY])(
    'refuses a maxTokens of %s',
    (maxTokens) => {
      expect(() => createAnthropicProvider({ apiKey: 'k', model: MODEL, maxTokens })).toThrow(
        RangeError,
      );
    },
  );

  it('names the maxTokens it refused', () => {
    expect(() => createAnthropicProvider({ apiKey: 'k', model: MODEL, maxTokens: 0 })).toThrow(
      new RangeError('maxTokens must be a whole number of at least 1, received 0'),
    );
  });

  it('says an unset environment variable is the likely cause of a NaN maxTokens', () => {
    expect(() =>
      createAnthropicProvider({ apiKey: 'k', model: MODEL, maxTokens: Number.NaN }),
    ).toThrow(/environment variable/);
  });

  it('shows a numeric string maxTokens in quotes so the cause is visible', () => {
    expect(() =>
      createAnthropicProvider({
        apiKey: 'k',
        model: MODEL,
        maxTokens: '1024' as unknown as number,
      }),
    ).toThrow(/received "1024"/);
  });

  it('accepts a maxTokens of 1 and sends it', async () => {
    const fetch = answer(toolAnswer(spec));
    await createAnthropicProvider({ apiKey: 'k', model: MODEL, maxTokens: 1, fetch }).generate(
      request(),
    );

    expect(sentBodyOf(fetch).max_tokens).toBe(1);
  });

  it('sends the model it was given, with 8192 max_tokens by default', async () => {
    const fetch = answer(toolAnswer(spec));
    await createAnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch }).generate(
      request(),
    );

    expect(sentBodyOf(fetch)).toMatchObject({ model: 'claude-opus-5', max_tokens: 8192 });
  });

  it('turns thinking off by default, because core budgets 1500ms', async () => {
    const fetch = answer(toolAnswer(spec));
    await createAnthropicProvider({ apiKey: 'k', model: MODEL, fetch }).generate(request());

    expect(sentBodyOf(fetch).thinking).toEqual({ type: 'disabled' });
  });

  it('sends no thinking at all when the caller passes null', async () => {
    const fetch = answer(toolAnswer(spec));
    await createAnthropicProvider({ apiKey: 'k', model: MODEL, thinking: null, fetch }).generate(
      request(),
    );

    expect(sentBodyOf(fetch).thinking).toBeUndefined();
  });
});

describe('what reaches the caller on a failure', () => {
  it('keeps the vendor error category but not the body it came in', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answer(
        {
          type: 'error',
          error: { type: 'invalid_request_error', message: 'user said: SHOPPER-SEARCH-TERM' },
        },
        400,
      ),
    });

    await expect(provider.generate(request())).rejects.toThrow(/400 \(invalid_request_error\)/);
    await expect(provider.generate(request())).rejects.not.toThrow(/SHOPPER-SEARCH-TERM/);
  });

  it('still names the status when the body is not JSON at all', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answerText('<html>502</html>', 502),
    });

    await expect(provider.generate(request())).rejects.toThrow(/anthropic responded 502/);
  });

  it('says a 200 body was not JSON without quoting it', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: answerText('SHOPPER-SEARCH-TERM', 200),
    });

    const error = await provider.generate(request()).catch((caught: unknown) => caught);

    expect(String(error)).toBe(
      'Error: anthropic returned a body that is not JSON (status 200, 19 characters)',
    );
    expect(inspect(error)).not.toContain('SHOPPER');
  });
});

describe('the base URL', () => {
  it('trims every trailing slash, not just one', async () => {
    const fetch = answer(toolAnswer(spec));
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      baseUrl: 'https://proxy.internal///',
      fetch,
    });

    await provider.generate(request());

    const [url] = (fetch as unknown as { mock: { calls: [string][] } }).mock.calls[0]!;
    expect(url).toBe('https://proxy.internal/v1/messages');
  });
});

const headersOf = (fetch: typeof globalThis.fetch) =>
  new Headers(
    (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]![1].headers,
  );

const thrownBy = (create: () => unknown): unknown => {
  try {
    create();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe('the headers', () => {
  it('sends the key, the API version and a JSON content type', async () => {
    const fetch = answer(toolAnswer(spec));
    await createAnthropicProvider({ apiKey: 'sk-ant-test', model: MODEL, fetch }).generate(
      request(),
    );

    expect(headersOf(fetch).get('x-api-key')).toBe('sk-ant-test');
    expect(headersOf(fetch).get('anthropic-version')).toBe('2023-06-01');
    expect(headersOf(fetch).get('content-type')).toBe('application/json');
  });

  it('gives each call its own copy, so a fetch that edits them cannot reach the next call', async () => {
    const seen: (string | null)[] = [];
    const fetch: typeof globalThis.fetch = async (_url, init) => {
      const headers = init?.headers as Headers;
      seen.push(headers.get('x-trace'));
      headers.set('x-trace', 'left-by-the-last-call');
      return new Response(JSON.stringify(toolAnswer(spec)));
    };
    const provider = createAnthropicProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());
    await provider.generate(request());

    expect(seen).toEqual([null, null]);
  });

  it.each([
    ['a line break', 'sk-ant-SECRET\n-123'],
    ['a carriage return', 'sk-ant-SECRET\r-123'],
    ['a NUL', 'sk-ant-SECRET\0-123'],
  ])('refuses a key with %s, without putting the key in the error', (_, apiKey) => {
    const error = thrownBy(() => createAnthropicProvider({ apiKey, model: MODEL }));

    expect(error).toBeInstanceOf(TypeError);
    expect(String(error)).toBe(
      "TypeError: apiKey can't be sent as a header: it has a line break, NUL or bad name",
    );
    expect(inspect(error)).not.toContain('SECRET');
  });

  it('names the workspace id it could not send, without its value', () => {
    const error = thrownBy(() =>
      createAnthropicProvider({
        apiKey: 'k',
        model: MODEL,
        workspaceId: 'wrkspc_SECRET\r\nX-Evil: 1',
      }),
    );

    expect(String(error)).toBe(
      "TypeError: workspaceId can't be sent as a header: it has a line break, NUL or bad name",
    );
    expect(inspect(error)).not.toContain('SECRET');
  });
});

describe('an identity-linked key', () => {
  it('sends the workspace the request acts in, when one is configured', async () => {
    const fetch = answer(toolAnswer(spec));
    const provider = createAnthropicProvider({
      apiKey: 'k',
      model: MODEL,
      workspaceId: 'wrkspc_1',
      fetch,
    });

    await provider.generate(request());

    expect(headersOf(fetch).get('anthropic-workspace-id')).toBe('wrkspc_1');
  });

  it('sends no workspace header when none is configured', async () => {
    const fetch = answer(toolAnswer(spec));
    const provider = createAnthropicProvider({ apiKey: 'k', model: MODEL, fetch });

    await provider.generate(request());

    expect(headersOf(fetch).has('anthropic-workspace-id')).toBe(false);
  });
});

describe('when the call never reaches the vendor', () => {
  it('names the transport fault instead of reporting a bare fetch failure', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: async () => {
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
        });
      },
    });

    await expect(provider.generate(request())).rejects.toThrow(/did not answer: ECONNREFUSED/);
  });

  it('names a timeout of its own fetch in words, not by its legacy number', async () => {
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
      fetch: async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      },
    });

    await expect(provider.generate(request())).rejects.toThrow(
      'anthropic did not answer: The operation was aborted due to timeout',
    );
  });

  it("lets the caller's own abort through unchanged", async () => {
    const controller = new AbortController();
    const provider = createAnthropicProvider({
      model: MODEL,
      apiKey: 'k',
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
