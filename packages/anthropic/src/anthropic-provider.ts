import { z } from 'zod';
import type {
  ComponentProvider,
  ProviderRequest,
  ProviderResult,
  TokenUsage,
} from '@rudra-js/core';

export interface AnthropicProviderOptions {
  apiKey: string;
  model: string;
  maxTokens?: number;
  baseUrl?: string;
  workspaceId?: string;
  thinking?: { type: 'adaptive' | 'disabled' } | null;
  fetch?: typeof globalThis.fetch;
}

const TOOL_NAME = 'emit_component_spec';

interface ToolUseBlock {
  type: 'tool_use';
  name: string;
  input: unknown;
}

interface MessagesReply {
  stop_reason?: string;
  content?: unknown;
  usage?: Record<string, unknown>;
}

function describeShape(input: unknown): string {
  if (input === null) return 'null';
  if (Array.isArray(input)) return `an array of ${input.length}`;
  if (typeof input !== 'object') return typeof input;

  // Counts the keys without naming them: they're free model text.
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

function isSpecToolUse(block: unknown): block is ToolUseBlock {
  if (typeof block !== 'object' || block === null) return false;
  const fields = block as Record<string, unknown>;
  return fields['type'] === 'tool_use' && fields['name'] === TOOL_NAME;
}

export function createAnthropicProvider(options: AnthropicProviderOptions): ComponentProvider {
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
  const thinking =
    options.thinking === undefined ? { type: 'disabled' as const } : options.thinking;
  const headers = buildHeaders(options);
  const call = options.fetch ?? globalThis.fetch;
  let baseUrl = options.baseUrl ?? 'https://api.anthropic.com';
  while (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);

  return {
    name: 'anthropic',
    model,

    async generate(request: ProviderRequest): Promise<ProviderResult> {
      request.signal.throwIfAborted();

      const body = {
        model,
        max_tokens: maxTokens,
        ...(thinking ? { thinking } : {}),
        system: [
          { type: 'text', text: request.system, cache_control: { type: 'ephemeral' } },
          {
            type: 'text',
            text: `Return that JSON as the input to the ${TOOL_NAME} tool, not as text. You may say a brief sentence first.`,
          },
        ],
        messages: [{ role: 'user', content: request.user }],
        tools: [
          {
            name: TOOL_NAME,
            description: 'Return the component specification.',
            input_schema: z.toJSONSchema(request.schema, { io: 'input' }),
          },
        ],
        tool_choice: { type: 'auto', disable_parallel_tool_use: true },
      };

      const response = await send(call, `${baseUrl}/v1/messages`, {
        method: 'POST',
        // A copy per call, so a fetch that edits it can't reach the next call.
        headers: new Headers(headers),
        signal: request.signal,
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const suffix = await errorTypeSuffix(response);
        throw new Error(`anthropic responded ${response.status}${suffix}`);
      }

      const text = await response.text();

      // No cause: the parser's own message quotes part of the body.
      let reply: unknown;
      try {
        reply = JSON.parse(text);
      } catch {
        throw new Error(
          `anthropic returned a body that is not JSON (status ${response.status}, ${text.length} characters)`,
        );
      }
      return readSpec(reply, request.schema, maxTokens);
    },
  };
}

// Built once, so a key with a line break fails at creation, and never with its value in the error.
function buildHeaders(options: AnthropicProviderOptions): Headers {
  const headers = new Headers();
  const entries: [string, string, string][] = [
    ['content-type', 'application/json', 'content-type'],
    ['x-api-key', options.apiKey, 'apiKey'],
    ['anthropic-version', '2023-06-01', 'anthropic-version'],
  ];
  if (options.workspaceId) {
    entries.push(['anthropic-workspace-id', options.workspaceId, 'workspaceId']);
  }
  for (const [name, value, label] of entries) {
    try {
      headers.set(name, value);
    } catch {
      throw new TypeError(
        `${label} can't be sent as a header: it has a line break, NUL or bad name`,
      );
    }
  }
  return headers;
}

function readSpec(
  reply: unknown,
  schema: ProviderRequest['schema'],
  maxTokens: number,
): ProviderResult {
  if (typeof reply !== 'object' || reply === null) {
    throw new Error(`anthropic returned ${reply === null ? 'null' : typeof reply}, not an object`);
  }

  const { stop_reason: stopReason, content, usage } = reply as MessagesReply;
  if (stopReason === 'max_tokens') {
    throw new Error(
      `anthropic stopped at the max_tokens budget (${maxTokens}) before returning a tool use`,
    );
  }
  if (stopReason === 'refusal') {
    throw new Error('anthropic refused to answer (stop_reason: refusal)');
  }

  const blocks = Array.isArray(content) ? content : [];
  const block = blocks.find(isSpecToolUse);
  if (!block) {
    throw new Error(`anthropic returned no ${TOOL_NAME} tool use`);
  }

  const asSent = schema.safeParse(block.input);
  const result = asSent.success ? asSent : schema.safeParse(unwrapSingleKey(block.input));
  if (!result.success) {
    throw new Error(
      `anthropic returned a ${TOOL_NAME} tool use that does not fit the schema. ` +
        `It sent ${describeShape(block.input)}.`,
      { cause: asSent.error },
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
    throw new Error(`anthropic did not answer: ${transportFault(error)}`, { cause: error });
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

async function errorTypeSuffix(response: Response): Promise<string> {
  try {
    const body: unknown = JSON.parse(await response.text());
    const type = (body as { error?: { type?: unknown } })?.error?.type;
    return typeof type === 'string' ? ` (${type})` : '';
  } catch {
    return '';
  }
}

const USAGE_FIELDS = [
  ['input_tokens', 'inputTokens'],
  ['output_tokens', 'outputTokens'],
  ['cache_read_input_tokens', 'cacheReadTokens'],
  ['cache_creation_input_tokens', 'cacheWriteTokens'],
] as const;

function toUsage(usage: Record<string, unknown> | undefined): TokenUsage | undefined {
  if (!usage) return undefined;

  const mapped: TokenUsage = {};
  for (const [from, to] of USAGE_FIELDS) {
    const value = usage[from];
    if (typeof value === 'number') mapped[to] = value;
  }
  return Object.keys(mapped).length > 0 ? mapped : undefined;
}
