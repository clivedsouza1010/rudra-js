import type { TokenUsage } from '@rudra-js/core';

export interface OpenAIProviderError extends Error {
  status?: number;
  usage?: TokenUsage;
}

export function providerError(
  message: string,
  details: { status?: number; usage?: TokenUsage } = {},
): OpenAIProviderError {
  const error: OpenAIProviderError = new Error(message);
  if (details.status !== undefined) error.status = details.status;
  if (details.usage !== undefined) error.usage = details.usage;
  return error;
}

// Typed for reading only: the body is whatever the server sent, so every field goes through ?.
export interface ChatReply {
  choices?: { finish_reason?: unknown; message?: { content?: unknown; refusal?: unknown } }[];
  usage?: {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    prompt_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null;
  };
}

// fetch's error quotes a URL it can't use, password included, so a bad one is refused here.
export function checkBaseUrl(raw: string): string {
  let baseUrl = raw;
  while (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);
  const url = URL.parse(baseUrl);
  if (url?.protocol !== 'http:' && url?.protocol !== 'https:') {
    throw new TypeError('baseUrl must be an absolute http or https URL');
  }
  if (url.username || url.password) {
    throw new TypeError('baseUrl must not hold a user name or password');
  }
  return baseUrl;
}

// Built once, so a bad key fails at creation. The Headers error would quote the value.
export function buildHeaders(
  apiKey: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  try {
    const headers = new Headers({
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    });
    for (const [name, value] of Object.entries(extra)) headers.set(name, value);
    return Object.fromEntries(headers);
  } catch {
    throw new TypeError(
      "apiKey or headers can't be sent as an HTTP header. Look for a line break, a NUL, a character outside Latin-1 or a bad header name.",
    );
  }
}

export function describeShape(input: unknown): string {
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
export function unwrapSingleKey(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined;
  const values = Object.values(input);
  return values.length === 1 ? values[0] : undefined;
}

// JSON.parse's own error quotes part of the text, so it's never passed on.
export function parseJson(
  text: string,
  what: string,
  details: { status?: number; usage?: TokenUsage } = {},
): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw providerError(
      `openai returned ${what} that is not JSON (${text.length} characters)`,
      details,
    );
  }
}

export async function send(call: typeof globalThis.fetch, url: string, init: RequestInit) {
  try {
    return await call(url, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    // No cause: the fetch error can quote a redirect's Location header.
    // oxlint-disable-next-line preserve-caught-error
    throw new Error(`openai did not answer: ${transportFault(error)}`);
  }
}

function transportFault(error: unknown): string {
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  // DOMException carries a legacy numeric code, so only a string code is used.
  const code = (cause as { code?: unknown } | null | undefined)?.code;
  if (typeof code === 'string') return code;
  return cause instanceof Error ? cause.message : String(cause);
}

// prompt_tokens includes cache reads and writes; core counts them apart.
export function toUsage(usage: ChatReply['usage']): TokenUsage | undefined {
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
