import type { ComponentProvider, ProviderRequest, ProviderResult } from '@rudra-js/core';
import { strictJsonSchema } from './strict-schema.js';
import {
  buildHeaders,
  checkBaseUrl,
  describeShape,
  parseJson,
  providerError,
  send,
  toUsage,
  unwrapSingleKey,
  type ChatReply,
  type OpenAIProviderError,
} from './utils.js';

export type { OpenAIProviderError };

// Same default as @rudra-js/anthropic.
const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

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

export function createOpenAIProvider(options: OpenAIProviderOptions): ComponentProvider {
  if (typeof options.model !== 'string' || options.model.trim() === '') {
    throw new TypeError(
      `model must be a non-empty string, received ${JSON.stringify(options.model)}`,
    );
  }
  const model = options.model;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) {
    const hint = Number.isNaN(maxTokens)
      ? ' (a common cause is Number() on an environment variable that is not set)'
      : '';
    const received = typeof maxTokens === 'string' ? JSON.stringify(maxTokens) : maxTokens;
    throw new RangeError(
      `maxTokens must be a whole number of at least 1, received ${received}${hint}`,
    );
  }

  const baseUrl = checkBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL);
  const headers = buildHeaders(options.apiKey, options.headers);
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
        // The body is never read, so cancel it or Node holds the connection until GC.
        void response.body?.cancel().catch(() => {});
        throw providerError(`openai responded ${response.status}`, { status: response.status });
      }

      const reply = parseJson(await response.text(), 'a body', {
        status: response.status,
      }) as ChatReply | null;
      return readSpec(reply, request.schema, maxTokens);
    },
  };
}

function readSpec(
  reply: ChatReply | null,
  schema: ProviderRequest['schema'],
  maxTokens: number,
): ProviderResult {
  const usage = toUsage(reply?.usage);
  const billed = usage ? { usage } : {};
  const choice = reply?.choices?.[0];
  if (!choice) throw providerError('openai returned no choices', billed);

  if (choice.finish_reason === 'length') {
    throw providerError(
      `openai stopped at the maxTokens budget (${maxTokens}) before finishing the JSON`,
      billed,
    );
  }
  if (choice.finish_reason === 'content_filter') {
    throw providerError('openai withheld the answer (finish_reason: content_filter)', billed);
  }
  if (choice.message?.refusal) {
    throw providerError('openai refused to answer (message.refusal)', billed);
  }

  const content = choice.message?.content;
  if (typeof content !== 'string') {
    throw providerError(
      `openai returned no message content (it sent ${describeShape(content)})`,
      billed,
    );
  }

  const parsed = parseJson(content, 'message content', billed);
  const asSent = schema.safeParse(parsed);
  const result = asSent.success ? asSent : schema.safeParse(unwrapSingleKey(parsed));
  // Don't attach the ZodError: on a strict schema it names unknown keys, which are model text.
  if (!result.success) {
    throw providerError(
      `openai returned JSON that does not fit the schema. It sent ${describeShape(parsed)}.`,
      billed,
    );
  }

  return usage ? { spec: result.data, usage } : { spec: result.data };
}
