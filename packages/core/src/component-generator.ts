import {
  SPEC_VERSION,
  generatedSpecSchema,
  type ComponentSpec,
  type DegradedReason,
  type GeneratedSpec,
  type SpecSource,
} from './component-spec.js';
import { buildFallbackSpec } from './fallback-component.js';
import { buildPrompt, type PromptPair } from './model-prompt.js';
import type { ComponentProvider, TokenUsage } from './provider.js';
import { reconcileSpec } from './reconciliation.js';
import type { RankOrder } from './product-selection.js';
import { fitCohortSpec } from './fit-to-shopper.js';
import { buildDigest, toCohortDigest, type SignalDigest } from './signal-digest.js';
import {
  assertFiniteAtLeastZero,
  cachedSpecSchema,
  createMemorySpecCache,
  isNullSpecCache,
  specCacheKey,
  type CachedSpec,
  type SpecCache,
} from './spec-cache.js';
import {
  parseTrackingInput,
  type TrackingInput,
  type TrackingInputDraft,
} from './tracking-input.js';

export interface GenerationEvent {
  key: string | null;
  source: SpecSource;
  elapsedMs: number;
  calledModel: boolean;
  violations?: string[];
  usage?: TokenUsage;
  degradedReason?: DegradedReason;
  error?: unknown;
  cache?: 'hit' | 'miss' | 'error' | 'timeout';
  background?: true;
}

export interface ComponentGeneratorOptions {
  provider?: ComponentProvider | null;
  cache?: SpecCache;
  modelTimeoutMs?: number;
  cacheTimeoutMs?: number;
  generation?: 'cohort' | 'per-shopper';
  rank?: RankOrder;
  waitForModel?: boolean;
  waitUntil?: (work: Promise<unknown>) => void;
  onEvent?: (event: GenerationEvent) => void;
}

export interface ComponentGenerator {
  generate(input: TrackingInputDraft): Promise<ComponentSpec>;
  generateDeterministic(input: TrackingInputDraft): ComponentSpec;
}

export class TimeoutError extends Error {
  constructor(label: string, milliseconds: number) {
    super(`${label} exceeded ${milliseconds}ms`);
    this.name = 'TimeoutError';
  }
}

async function withinBudget<T>(
  label: string,
  milliseconds: number,
  start: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired: TimeoutError | undefined;

  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      expired = new TimeoutError(label, milliseconds);
      controller.abort();
      reject(expired);
    }, milliseconds);
  });

  try {
    return await Promise.race([start(controller.signal), deadline]);
  } catch (error) {
    throw expired ?? error;
  } finally {
    clearTimeout(timer);
  }
}

// No page waits on a write, so this only stops a hung store holding a key or a host open forever.
const CACHE_WRITE_TIMEOUT_MS = 5_000;

interface CacheRead {
  outcome: NonNullable<GenerationEvent['cache']>;
  entry?: CachedSpec;
}

interface ModelCall {
  spec: GeneratedSpec | null;
  generatedAt: number;
  usage?: TokenUsage;
  failedWrite?: { error: unknown };
}

interface Settings {
  provider: ComponentProvider | null;
  cache: SpecCache;
  generation: NonNullable<ComponentGeneratorOptions['generation']>;
  rank: RankOrder;
  modelTimeoutMs: number;
  cacheTimeoutMs: number;
  waitForModel: boolean;
  waitUntil: ComponentGeneratorOptions['waitUntil'];
  onEvent: ComponentGeneratorOptions['onEvent'];
  inFlight: Map<string, Promise<ModelCall>>;
}

interface Run {
  input: TrackingInput;
  digest: SignalDigest;
  promptDigest: SignalDigest;
  startedAt: number;
}

type Found =
  | { spec: GeneratedSpec; generatedAt: number; source: 'cache' | 'llm'; details: EventDetails }
  | { failed: DegradedReason; details: EventDetails };

type EventDetails = Pick<
  GenerationEvent,
  'calledModel' | 'usage' | 'violations' | 'cache' | 'error'
>;

export function createComponentGenerator(
  options: ComponentGeneratorOptions = {},
): ComponentGenerator {
  const generation = options.generation ?? 'cohort';
  const rank = options.rank ?? 'signals';
  const waitForModel = options.waitForModel ?? true;
  const modelTimeoutMs = options.modelTimeoutMs ?? (waitForModel ? 1_500 : 30_000);
  const cacheTimeoutMs = options.cacheTimeoutMs ?? 50;
  assertOneOf('generation', generation, ['cohort', 'per-shopper']);
  assertOneOf('rank', rank, ['signals', 'given']);
  assertTimerDelay('modelTimeoutMs', modelTimeoutMs);
  assertTimerDelay('cacheTimeoutMs', cacheTimeoutMs);
  if (!waitForModel) assertPagesCanBeServed(generation, options.cache);

  const settings: Settings = {
    provider: options.provider ?? null,
    cache: options.cache ?? createMemorySpecCache(),
    generation,
    rank,
    modelTimeoutMs,
    cacheTimeoutMs,
    waitForModel,
    waitUntil: options.waitUntil,
    onEvent: options.onEvent,
    inFlight: new Map(),
  };

  return {
    generate: (draft) => generate(settings, draft),
    generateDeterministic: (draft) => generateDeterministic(settings, draft),
  };
}

function assertTimerDelay(name: string, value: number): void {
  assertFiniteAtLeastZero(name, value);
  if (value > 2_147_483_647) {
    throw new RangeError(`${name} must be at most 2147483647 (about 24.8 days), received ${value}`);
  }
}

function assertOneOf(name: string, value: string, allowed: readonly string[]): void {
  if (allowed.includes(value)) return;
  throw new RangeError(
    `${name} must be ${allowed.map((a) => `'${a}'`).join(' or ')}, received ${JSON.stringify(value)}`,
  );
}

function assertPagesCanBeServed(
  generation: Settings['generation'],
  cache: SpecCache | undefined,
): void {
  if (generation === 'per-shopper') {
    throw new RangeError(
      "waitForModel: false needs generation: 'cohort'. A per-shopper prompt changes with " +
        'almost every view, so the call it starts would almost never reach a page.',
    );
  }
  if (cache && isNullSpecCache(cache)) {
    throw new RangeError(
      'waitForModel: false needs a cache that keeps entries. Pages only get the answer ' +
        'from the cache, so with createNullSpecCache() no call would ever reach one.',
    );
  }
}

const USAGE_KEYS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const;

function extractUsageFromError(error: unknown): TokenUsage | undefined {
  try {
    if (typeof error !== 'object' || error === null || !('usage' in error)) return undefined;
    const candidate = error.usage;
    if (typeof candidate !== 'object' || candidate === null) return undefined;

    const usage: TokenUsage = {};
    for (const key of USAGE_KEYS) {
      const value = (candidate as Record<string, unknown>)[key];
      if (typeof value === 'number' && Number.isFinite(value)) usage[key] = value;
    }
    return Object.keys(usage).length > 0 ? usage : undefined;
  } catch {
    return undefined;
  }
}

async function generate(settings: Settings, draft: TrackingInputDraft): Promise<ComponentSpec> {
  const run = startRun(settings, draft);
  const provider = settings.provider;
  if (!provider) return fallback(settings, run, null, 'no-provider');

  const prompt = buildPrompt(run.input, run.promptDigest);
  const key = specCacheKey(prompt, provider);
  const found = await findSpec(settings, provider, prompt, key);
  if ('failed' in found) return fallback(settings, run, key, found.failed, found.details);

  const reconciled = shapeForShopper(settings, run, found.spec);
  const { usage, ...seen } = found.details;
  const details = { ...seen, violations: reconciled.violations, ...(usage ? { usage } : {}) };
  if (!reconciled.isUsable) return fallback(settings, run, key, 'unusable-on-serve', details);

  const finishedAt = Date.now();
  report(settings, {
    key,
    source: found.source,
    elapsedMs: finishedAt - run.startedAt,
    ...details,
  });

  return {
    ...reconciled.spec,
    specVersion: SPEC_VERSION,
    slot: run.digest.slot,
    source: found.source,
    generatedAt: found.generatedAt,
    latencyMs: finishedAt - run.startedAt,
    provider: provider.name,
    model: provider.model,
  };
}

function generateDeterministic(settings: Settings, draft: TrackingInputDraft): ComponentSpec {
  return fallback(settings, startRun(settings, draft), null, 'requested');
}

function startRun(settings: Settings, draft: TrackingInputDraft): Run {
  const startedAt = Date.now();
  const input = parseTrackingInput(draft);
  const digest = buildDigest(input);
  const promptDigest = settings.generation === 'cohort' ? toCohortDigest(digest) : digest;
  return { input, digest, promptDigest, startedAt };
}

async function findSpec(
  settings: Settings,
  provider: ComponentProvider,
  prompt: PromptPair,
  key: string,
): Promise<Found> {
  const read = await readCache(settings, key);
  if (read.entry) {
    const details = { calledModel: false, cache: read.outcome };
    return { spec: read.entry.spec, generatedAt: read.entry.generatedAt, source: 'cache', details };
  }

  if (!settings.waitForModel) {
    if (read.outcome === 'miss') fillInBackground(settings, provider, prompt, key);
    return { failed: 'not-cached', details: { calledModel: false, cache: read.outcome } };
  }

  const calledModel = !settings.inFlight.has(key);
  let call: ModelCall;
  try {
    call = await sharedCall(
      settings,
      key,
      () => askModel(settings, provider, prompt),
      ({ spec, generatedAt }) => spec && storeInBackground(settings, key, { spec, generatedAt }),
    );
  } catch (error) {
    const failed = error instanceof TimeoutError ? 'timeout' : 'provider-error';
    const usage = extractUsageFromError(error);
    return {
      failed,
      details: { calledModel, cache: read.outcome, error, ...(usage ? { usage } : {}) },
    };
  }

  const details: EventDetails = { calledModel, cache: read.outcome };
  if (call.usage) details.usage = call.usage;
  if (!call.spec) return { failed: 'invalid-generation', details };

  return { spec: call.spec, generatedAt: call.generatedAt, source: 'llm', details };
}

async function readCache(settings: Settings, key: string): Promise<CacheRead> {
  try {
    const stored = await withinBudget('cache read', settings.cacheTimeoutMs, () =>
      settings.cache.get(key),
    );
    const parsed = cachedSpecSchema.safeParse(stored);
    return parsed.success ? { outcome: 'hit', entry: parsed.data } : { outcome: 'miss' };
  } catch (error) {
    return { outcome: error instanceof TimeoutError ? 'timeout' : 'error' };
  }
}

function writeCache(settings: Settings, key: string, cached: CachedSpec): Promise<void> {
  return withinBudget('cache write', CACHE_WRITE_TIMEOUT_MS, () => settings.cache.set(key, cached));
}

async function askModel(
  settings: Settings,
  provider: ComponentProvider,
  prompt: PromptPair,
): Promise<ModelCall> {
  const result = await withinBudget('generation', settings.modelTimeoutMs, (signal) =>
    provider.generate({
      system: prompt.system,
      user: prompt.user,
      schema: generatedSpecSchema,
      signal,
    }),
  );
  const parsed = generatedSpecSchema.safeParse(result.spec);
  return {
    spec: parsed.success ? parsed.data : null,
    generatedAt: Date.now(),
    ...(result.usage ? { usage: result.usage } : {}),
  };
}

function sharedCall(
  settings: Settings,
  key: string,
  ask: () => Promise<ModelCall>,
  hold: (call: ModelCall) => unknown = () => {},
): Promise<ModelCall> {
  const running = settings.inFlight.get(key);
  if (running) return running;
  const started = ask();
  settings.inFlight.set(key, started);
  const release = () => settings.inFlight.delete(key);
  started.then(hold).then(release, release);
  return started;
}

function fillInBackground(
  settings: Settings,
  provider: ComponentProvider,
  prompt: PromptPair,
  key: string,
): void {
  if (settings.inFlight.has(key)) return;

  const startedAt = Date.now();
  const finished = (
    source: SpecSource,
    details: Pick<GenerationEvent, 'cache' | 'error' | 'usage' | 'degradedReason'>,
  ) =>
    report(settings, {
      key,
      source,
      elapsedMs: Date.now() - startedAt,
      calledModel: true,
      ...details,
      background: true,
    });

  const askAndStore = async (): Promise<ModelCall> => {
    const call = await askModel(settings, provider, prompt);
    if (!call.spec) return call;
    try {
      await writeCache(settings, key, { spec: call.spec, generatedAt: call.generatedAt });
      return call;
    } catch (error) {
      return { ...call, failedWrite: { error } };
    }
  };

  const work = sharedCall(settings, key, askAndStore).then(
    (call) => {
      const usage = call.usage ? { usage: call.usage } : {};
      if (!call.spec) {
        finished('fallback', { ...usage, degradedReason: 'invalid-generation' });
      } else if (call.failedWrite) {
        const { error } = call.failedWrite;
        const cache = error instanceof TimeoutError ? 'timeout' : 'error';
        finished('fallback', { cache, error, ...usage });
      } else {
        finished('llm', usage);
      }
    },
    (error: unknown) => {
      const degradedReason = error instanceof TimeoutError ? 'timeout' : 'provider-error';
      const usage = extractUsageFromError(error);
      finished('fallback', { error, ...(usage ? { usage } : {}), degradedReason });
    },
  );

  try {
    settings.waitUntil?.(work);
  } catch {}
}

function storeInBackground(settings: Settings, key: string, cached: CachedSpec): Promise<void> {
  const write = writeCache(settings, key, cached).catch(() => {});
  try {
    settings.waitUntil?.(write);
  } catch {}
  return write;
}

function shapeForShopper(settings: Settings, run: Run, spec: GeneratedSpec) {
  if (settings.generation !== 'cohort') {
    return reconcileSpec(spec, run.input, run.digest, new Map<string, string>());
  }
  const fitted = fitCohortSpec(spec, run.input, run.digest, settings.rank);
  return reconcileSpec(fitted.spec, run.input, run.digest, fitted.ourReasons, run.promptDigest);
}

function fallback(
  settings: Settings,
  run: Run,
  key: string | null,
  degradedReason: DegradedReason,
  details: EventDetails = { calledModel: false },
): ComponentSpec {
  const finishedAt = Date.now();
  report(settings, {
    key,
    source: 'fallback',
    elapsedMs: finishedAt - run.startedAt,
    ...details,
    degradedReason,
  });

  return {
    ...buildFallbackSpec(run.input, run.digest, { rank: settings.rank }),
    specVersion: SPEC_VERSION,
    slot: run.digest.slot,
    source: 'fallback',
    generatedAt: finishedAt,
    latencyMs: finishedAt - run.startedAt,
    provider: null,
    model: null,
    degradedReason,
  };
}

function report(settings: Settings, event: GenerationEvent): void {
  try {
    settings.onEvent?.(event);
  } catch {}
}
