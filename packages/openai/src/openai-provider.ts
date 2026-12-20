import type {
  ComponentProvider,
  ProviderRequest,
  ProviderResult,
  TokenUsage,
} from '@rudra-js/core';
import { strictJsonSchema } from './strict-schema.js';

export interface OpenAIProviderOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  maxTokens?: number;
  reasoningEffort?: string;
  store?: boolean;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
}

// Typed for reading only: the body is whatever the server sent, so every field goes through ?.
interface ChatReply {
  choices?: { finish_reason?: unknown; message?: { content?: unknown; refusal?: unknown } }[];
  usage?: {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    prompt_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null;
  };
}

function describeShape(input: unknown): string {
  if (input === null) return 'null';
  if (Array.isArray(input)) return `an array of ${input.length}`;
  if (typeof input !== 'object') return typeof input;

  // Counts the keys without naming them: if the server doesn't enforce the schema, they're model text.
  const count = Object.keys(input).length;
  return count === 0
    ? 'an empty object'
    : `an object with ${count} ${count === 1 ? 'key' : 'keys'}`;
}

// Some models wrap the spec in one key when the server doesn't enforce the schema.
function unwrapSingleKey(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined;
  const values = Object.values(input);
  return values.length === 1 ? values[0] : undefined;
}

export function createOpenAIProvider(options: OpenAIProviderOptions): ComponentProvider {
  if (typeof options.model !== 'string' || options.model.trim() === '') {
    throw new TypeError(
      `model must be a non-empty string, received ${JSON.stringify(options.model)}`,
    );
  }
  const model = options.model;
  const maxTokens = options.maxTokens ?? 8192;
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) {
    const hint = Number.isNaN(maxTokens)
      ? ' (a common cause is Number() on an environment variable that is not set)'
      : '';
    const received = typeof maxTokens === 'string' ? JSON.stringify(maxTokens) : maxTokens;
    throw new RangeError(
      `maxTokens must be a whole number of at least 1, received ${received}${hint}`,
    );
  }

  let baseUrl = options.baseUrl ?? 'https://api.openai.com/v1';
  while (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);
  // fetch's error quotes a URL it can't use, password included, so a bad one is refused here.
  const url = URL.parse(baseUrl);
  if (url?.protocol !== 'http:' && url?.protocol !== 'https:') {
    throw new TypeError('baseUrl must be an absolute http or https URL');
  }
  if (url.username || url.password) {
    throw new TypeError('baseUrl must not hold a user name or password');
  }

  const headers = buildHeaders(options);
  const call = options.fetch ?? globalThis.fetch;

  return {
    name: 'openai',
    model,

    async generate(request: ProviderRequest): Promise<ProviderResult> {
      request.signal.throwIfAborted();

      const body = {
        model,
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.user },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'component_spec',
            strict: true,
            schema: strictJsonSchema(request.schema),
          },
        },
        max_completion_tokens: maxTokens,
        // JSON.stringify leaves this out when it's unset.
        reasoning_effort: options.reasoningEffort,
        store: options.store ?? false,
      };

      const response = await send(call, `${baseUrl}/chat/completions`, {
        method: 'POST',
        // A fresh copy each call, so a custom fetch that changes it can't affect the next one.
        headers: { ...headers },
        signal: request.signal,
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        throw new Error(`openai responded ${response.status}${await errorSuffix(response)}`);
      }

      const reply = parseJson(await response.text(), 'a body') as ChatReply | null;
      return readSpec(reply, request.schema, maxTokens);
    },
  };
}

// Built once, so a bad key fails at creation. The Headers error would quote the value.
function buildHeaders(options: OpenAIProviderOptions): Record<string, string> {
  try {
    const headers = new Headers({
      'content-type': 'application/json',
      authorization: `Bearer ${options.apiKey}`,
    });
    for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value);
    return Object.fromEntries(headers);
  } catch {
    throw new TypeError(
      "apiKey or headers can't be sent as an HTTP header. Look for a line break, a NUL, a character outside Latin-1 or a bad header name.",
    );
  }
}

function readSpec(
  reply: ChatReply | null,
  schema: ProviderRequest['schema'],
  maxTokens: number,
): ProviderResult {
  const choice = reply?.choices?.[0];
  if (!choice) throw new Error('openai returned no choices');

  if (choice.finish_reason === 'length') {
    throw new Error(
      `openai stopped at the maxTokens budget (${maxTokens}) before finishing the JSON`,
    );
  }
  if (choice.finish_reason === 'content_filter') {
    throw new Error('openai withheld the answer (finish_reason: content_filter)');
  }
  if (choice.message?.refusal) throw new Error('openai refused to answer (message.refusal)');

  const content = choice.message?.content;
  if (typeof content !== 'string') {
    throw new Error(`openai returned no message content (it sent ${describeShape(content)})`);
  }

  const parsed = parseJson(content, 'message content');
  const asSent = schema.safeParse(parsed);
  const result = asSent.success ? asSent : schema.safeParse(unwrapSingleKey(parsed));
  // Don't attach the ZodError: on a strict schema it names unknown keys, which are model text.
  if (!result.success) {
    throw new Error(
      `openai returned JSON that does not fit the schema. It sent ${describeShape(parsed)}.`,
    );
  }

  const usage = toUsage(reply?.usage);
  return usage ? { spec: result.data, usage } : { spec: result.data };
}

// JSON.parse's own error quotes part of the text, so it's never passed on.
function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`openai returned ${what} that is not JSON (${text.length} characters)`);
  }
}

async function send(call: typeof globalThis.fetch, url: string, init: RequestInit) {
  try {
    return await call(url, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new Error(`openai did not answer: ${transportFault(error)}`, { cause: error });
  }
}

function transportFault(error: unknown): string {
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  // DOMException carries a legacy numeric code, so only a string code is used.
  const code = (cause as { code?: unknown } | null | undefined)?.code;
  if (typeof code === 'string') return code;
  return cause instanceof Error ? cause.message : String(cause);
}

// Keeps an error's type, code and param but never its message, which can quote the request.
async function errorSuffix(response: Response): Promise<string> {
  try {
    const { error } = JSON.parse(await response.text()) as { error?: Record<string, unknown> };
    const parts = [error?.type, error?.code, error?.param].filter(
      (part) => typeof part === 'string' && part !== '',
    );
    return parts.length > 0 ? ` (${parts.join(', ')})` : '';
  } catch {
    return '';
  }
}

// prompt_tokens includes cache reads and writes; core counts them apart.
function toUsage(usage: ChatReply['usage']): TokenUsage | undefined {
  const prompt = usage?.prompt_tokens;
  const completion = usage?.completion_tokens;
  const read = usage?.prompt_tokens_details?.cached_tokens;
  const write = usage?.prompt_tokens_details?.cache_write_tokens;

  const mapped: TokenUsage = {};
  if (typeof read === 'number') mapped.cacheReadTokens = read;
  if (typeof write === 'number') mapped.cacheWriteTokens = write;
  if (typeof prompt === 'number') {
    mapped.inputTokens = Math.max(
      0,
      prompt - (mapped.cacheReadTokens ?? 0) - (mapped.cacheWriteTokens ?? 0),
    );
  }
  if (typeof completion === 'number') mapped.outputTokens = completion;
  return Object.keys(mapped).length > 0 ? mapped : undefined;
}
