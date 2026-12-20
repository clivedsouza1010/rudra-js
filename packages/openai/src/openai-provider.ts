import type {
  ComponentProvider,
  ProviderRequest,
  ProviderResult,
  TokenUsage,
} from '@rudra-js/core';
import { strictJsonSchema } from './strict-schema.js';

export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface OpenAIProviderOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  maxTokens?: number;
  reasoningEffort?: ReasoningEffort;
  responseFormat?: 'json_schema' | 'json_object';
  store?: boolean | null;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
}

const SCHEMA_NAME = 'component_spec';

interface ChatReply {
  choices?: unknown;
  error?: unknown;
  usage?: Record<string, unknown>;
}

interface Choice {
  finish_reason?: unknown;
  message?: { content?: unknown; refusal?: unknown };
}

function describeShape(input: unknown): string {
  if (input === null) return 'null';
  if (Array.isArray(input)) return `an array of ${input.length}`;
  if (typeof input !== 'object') return typeof input;

  // Counts the keys without naming them: outside strict mode they're free model text.
  const count = Object.keys(input).length;
  return count === 0
    ? 'an empty object'
    : `an object with ${count} ${count === 1 ? 'key' : 'keys'}`;
}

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
  const responseFormat = options.responseFormat ?? 'json_schema';
  if (responseFormat !== 'json_schema' && responseFormat !== 'json_object') {
    throw new TypeError(
      `responseFormat must be 'json_schema' or 'json_object', received ${JSON.stringify(responseFormat)}`,
    );
  }
  const store = options.store === undefined ? false : options.store;
  const headers = buildHeaders(options);
  const call = options.fetch ?? globalThis.fetch;
  const baseUrl = checkBaseUrl(options.baseUrl ?? 'https://api.openai.com/v1');

  return {
    name: 'openai',
    model,

    async generate(request: ProviderRequest): Promise<ProviderResult> {
      request.signal.throwIfAborted();

      const schema = strictJsonSchema(request.schema);
      const strict = responseFormat === 'json_schema';
      const body = {
        model,
        // One system message: some chat templates reject a second one.
        messages: [
          {
            role: 'system',
            content: strict
              ? request.system
              : `${request.system}\n\nReturn one JSON object that matches this JSON Schema, and nothing else:\n${JSON.stringify(schema)}`,
          },
          { role: 'user', content: request.user },
        ],
        response_format: strict
          ? { type: 'json_schema', json_schema: { name: SCHEMA_NAME, strict: true, schema } }
          : { type: 'json_object' },
        max_completion_tokens: maxTokens,
        ...(options.reasoningEffort === undefined
          ? {}
          : { reasoning_effort: options.reasoningEffort }),
        ...(store === null ? {} : { store }),
      };

      const response = await send(call, `${baseUrl}/chat/completions`, {
        method: 'POST',
        // A fresh copy each call, so a custom fetch that changes it can't affect the next one.
        headers: { ...headers },
        signal: request.signal,
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const suffix = await errorSuffix(response);
        throw new Error(`openai responded ${response.status}${suffix}`);
      }

      const text = await response.text();
      let reply: unknown;
      try {
        reply = JSON.parse(text);
      } catch {
        throw new Error(
          `openai returned a body that is not JSON (status ${response.status}, ${text.length} characters)`,
        );
      }
      return readSpec(reply, request.schema, maxTokens);
    },
  };
}

// Checked once, so a bad key fails at creation, and never with its value in the error.
function buildHeaders(options: OpenAIProviderOptions): Record<string, string> {
  const headers = new Headers();
  const entries: [string, string, string][] = [
    ['content-type', 'application/json', 'content-type'],
    ['authorization', `Bearer ${options.apiKey}`, 'apiKey'],
    ...Object.entries(options.headers ?? {}).map(([name, value]): [string, string, string] => [
      name,
      value,
      `headers[${JSON.stringify(name)}]`,
    ]),
  ];
  for (const [name, value, label] of entries) {
    try {
      headers.set(name, value);
    } catch {
      throw new TypeError(
        `${label} can't be sent as an HTTP header. Look for a line break, a NUL, a character outside Latin-1 or a bad header name.`,
      );
    }
  }
  return Object.fromEntries(headers);
}

// fetch quotes a URL with a user name or password in its error, so it's refused here instead.
function checkBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new TypeError('baseUrl must be an absolute http or https URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TypeError('baseUrl must be an absolute http or https URL');
  }
  if (url.username !== '' || url.password !== '') {
    throw new TypeError('baseUrl must not hold a user name or password');
  }
  if (/[?#]/.test(raw)) {
    throw new TypeError(
      'baseUrl must not have a query or fragment, because /chat/completions is added to its end',
    );
  }
  let base = raw;
  while (base.endsWith('/')) base = base.slice(0, -1);
  return base;
}

function readSpec(
  reply: unknown,
  schema: ProviderRequest['schema'],
  maxTokens: number,
): ProviderResult {
  if (typeof reply !== 'object' || reply === null) {
    throw new Error(`openai returned ${reply === null ? 'null' : typeof reply}, not an object`);
  }

  const { choices, error, usage } = reply as ChatReply;
  const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
  if (typeof first !== 'object' || first === null) {
    // OpenRouter can answer 200 with only an error in the body.
    if (typeof error === 'object' && error !== null) {
      throw new Error(
        `openai answered with an error instead of a completion${errorSuffixOf(error)}`,
      );
    }
    throw new Error('openai returned no choices');
  }

  const { finish_reason: finishReason, message } = first as Choice;
  if (finishReason === 'length') {
    throw new Error(
      `openai stopped at the maxTokens budget (${maxTokens}) before finishing the JSON`,
    );
  }
  if (finishReason === 'content_filter') {
    throw new Error('openai withheld the answer (finish_reason: content_filter)');
  }
  if (typeof message?.refusal === 'string' && message.refusal !== '') {
    throw new Error('openai refused to answer (message.refusal)');
  }

  const content = message?.content;
  if (typeof content !== 'string') {
    throw new Error(`openai returned no message content (it sent ${describeShape(content)})`);
  }

  // No cause: the parser's own message quotes part of the reply.
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error(
      `openai returned message content that is not JSON (${content.length} characters)`,
    );
  }

  const asSent = schema.safeParse(parsed);
  const result = asSent.success ? asSent : schema.safeParse(unwrapSingleKey(parsed));
  // No cause: a strict schema's ZodError names the unknown keys, and those are model text.
  if (!result.success) {
    throw new Error(
      `openai returned JSON that does not fit the schema. It sent ${describeShape(parsed)}.`,
    );
  }

  const tokenUsage = toUsage(usage);
  return tokenUsage ? { spec: result.data, usage: tokenUsage } : { spec: result.data };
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
  if (typeof cause === 'object' && cause !== null && 'code' in cause) {
    if (typeof cause.code === 'string') return cause.code;
  }
  if (cause instanceof Error) return cause.message;
  return String(cause);
}

async function errorSuffix(response: Response): Promise<string> {
  try {
    const body: unknown = JSON.parse(await response.text());
    const error = typeof body === 'object' && body !== null ? (body as ChatReply).error : undefined;
    return errorSuffixOf(error, response.status);
  } catch {
    return '';
  }
}

// Keeps an error's type, code and param but never its message, which can quote the request.
function errorSuffixOf(error: unknown, status?: number): string {
  if (typeof error !== 'object' || error === null) return '';
  const fields = error as Record<string, unknown>;
  const parts = ['type', 'code', 'param']
    .map((field) => fields[field])
    .filter((value) => (typeof value === 'string' && value !== '') || typeof value === 'number')
    .map(String)
    .filter((value) => value !== String(status));
  return parts.length > 0 ? ` (${parts.join(', ')})` : '';
}

// OpenAI counts cached and cache-write tokens inside prompt_tokens; core counts them apart.
function toUsage(usage: Record<string, unknown> | undefined): TokenUsage | undefined {
  if (typeof usage !== 'object' || usage === null) return undefined;

  const details = usage['prompt_tokens_details'];
  const detail = (field: string) => {
    if (typeof details !== 'object' || details === null) return undefined;
    const value = (details as Record<string, unknown>)[field];
    return typeof value === 'number' ? value : undefined;
  };
  const prompt = usage['prompt_tokens'];
  const completion = usage['completion_tokens'];
  const cacheRead = detail('cached_tokens');
  const cacheWrite = detail('cache_write_tokens');

  const mapped: TokenUsage = {};
  if (typeof prompt === 'number') {
    mapped.inputTokens = Math.max(0, prompt - (cacheRead ?? 0) - (cacheWrite ?? 0));
  }
  if (typeof completion === 'number') mapped.outputTokens = completion;
  if (cacheRead !== undefined) mapped.cacheReadTokens = cacheRead;
  if (cacheWrite !== undefined) mapped.cacheWriteTokens = cacheWrite;
  return Object.keys(mapped).length > 0 ? mapped : undefined;
}
