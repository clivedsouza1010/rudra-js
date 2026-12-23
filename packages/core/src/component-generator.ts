import type { ScreeningPhrases } from './claim-screening.js';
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
import {
  checkCohortCacheability,
  reconcileSpec,
  type CacheabilityResult,
} from './reconciliation.js';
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
  bannedPhrases?: readonly string[];
  allowedPhrases?: readonly string[];
  hasNumeralInstruction?: boolean;
  now?: () => number;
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
const UNUSABLE_RETRY_COOLDOWN_MS = 10_000;
const MAX_UNUSABLE_COOLDOWNS = 1_000;

interface UnusableCooldown {
  until: number;
  violations: readonly string[];
}

interface CacheRead {
  outcome: NonNullable<GenerationEvent['cache']>;
  entry?: CachedSpec;
}

interface ModelCall {
  spec: GeneratedSpec | null;
  generatedAt: number;
  usage?: TokenUsage;
  isCacheable?: boolean;
  failedWrite?: { error: unknown };
  unusableViolations?: string[];
}

interface Settings {
  provider: ComponentProvider | null;
  cache: SpecCache;
  hasRealCache: boolean;
  generation: NonNullable<ComponentGeneratorOptions['generation']>;
  rank: RankOrder;
  modelTimeoutMs: number;
  cacheTimeoutMs: number;
  waitForModel: boolean;
  waitUntil: ComponentGeneratorOptions['waitUntil'];
  onEvent: ComponentGeneratorOptions['onEvent'];
  phrases: ScreeningPhrases | undefined;
  hasNumeralInstruction: boolean;
  now: () => number;
  inFlight: Map<string, Promise<ModelCall>>;
  unusableUntil: Map<string, UnusableCooldown>;
}

interface Run {
  input: TrackingInput;
  digest: SignalDigest;
  promptDigest: SignalDigest;
  hasExplicitLocale: boolean;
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
  const hasNumeralInstruction = options.hasNumeralInstruction ?? false;
  const now = options.now ?? Date.now;

  assertOneOf('generation', generation, ['cohort', 'per-shopper']);
  assertOneOf('rank', rank, ['signals', 'given']);
  assertTimerDelay('modelTimeoutMs', modelTimeoutMs);
  assertTimerDelay('cacheTimeoutMs', cacheTimeoutMs);
  if (typeof hasNumeralInstruction !== 'boolean') {
    throw new TypeError(
      `hasNumeralInstruction must be a boolean, received ${JSON.stringify(hasNumeralInstruction)}`,
    );
  }
  if (typeof now !== 'function') {
    throw new TypeError(`now must be a function, received ${typeof now}`);
  }
  const bannedPhrases = copyPhraseList('bannedPhrases', options.bannedPhrases);
  const allowedPhrases = copyPhraseList('allowedPhrases', options.allowedPhrases);
  const phrases: ScreeningPhrases | undefined =
    bannedPhrases !== undefined || allowedPhrases !== undefined
      ? {
          ...(bannedPhrases !== undefined ? { bannedPhrases } : {}),
          ...(allowedPhrases !== undefined ? { allowedPhrases } : {}),
        }
      : undefined;

  if (!waitForModel) assertPagesCanBeServed(generation, options.cache);

  const cache = options.cache ?? createMemorySpecCache();
  const settings: Settings = {
    provider: options.provider ?? null,
    cache,
    hasRealCache: !isNullSpecCache(cache),
    generation,
    rank,
    modelTimeoutMs,
    cacheTimeoutMs,
    waitForModel,
    waitUntil: options.waitUntil,
    onEvent: options.onEvent,
    phrases,
    hasNumeralInstruction,
    now,
    inFlight: new Map(),
    unusableUntil: new Map(),
  };

  return {
    generate: (draft) => generate(settings, draft),
    generateDeterministic: (draft) => generateDeterministic(settings, draft),
  };
}

function copyPhraseList(
  name: string,
  phrases: readonly string[] | undefined,
): readonly string[] | undefined {
  if (phrases === undefined) return undefined;
  if (!Array.isArray(phrases) || phrases.some((entry) => typeof entry !== 'string')) {
    throw new TypeError(`${name} must be an array of strings`);
  }
  return Object.freeze([...phrases]);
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

function activeUnusableCooldown(settings: Settings, key: string): UnusableCooldown | undefined {
  if (!settings.hasRealCache) return undefined;
  const entry = settings.unusableUntil.get(key);
  if (!entry) return undefined;
  if (entry.until > settings.now()) return entry;
  settings.unusableUntil.delete(key);
  return undefined;
}

function noteUnusableCooldown(
  settings: Settings,
  key: string,
  violations: readonly string[],
): void {
  if (!settings.hasRealCache) return;
  const nowMs = settings.now();
  settings.unusableUntil.delete(key);
  if (settings.unusableUntil.size >= MAX_UNUSABLE_COOLDOWNS) {
    for (const [storedKey, entry] of settings.unusableUntil) {
      if (entry.until <= nowMs) settings.unusableUntil.delete(storedKey);
    }
    if (settings.unusableUntil.size >= MAX_UNUSABLE_COOLDOWNS) {
      const oldest = settings.unusableUntil.keys().next().value;
      if (oldest !== undefined) settings.unusableUntil.delete(oldest);
    }
  }
  settings.unusableUntil.set(key, {
    until: nowMs + UNUSABLE_RETRY_COOLDOWN_MS,
    violations: [...violations],
  });
}

function checkSpecCacheability(
  settings: Settings,
  run: Run,
  spec: GeneratedSpec,
): CacheabilityResult {
  if (settings.generation === 'cohort') {
    return checkCohortCacheability(spec, run.input, settings.phrases);
  }
  if (!run.input.candidates.some((product) => product.isInStock)) {
    return { isCacheable: true, violations: [] };
  }
  const reconciled = reconcileSpec(
    spec,
    run.input,
    run.digest,
    new Map<string, string>(),
    run.digest,
    settings.phrases,
  );
  return { isCacheable: reconciled.isUsable, violations: reconciled.violations };
}

async function generate(settings: Settings, draft: TrackingInputDraft): Promise<ComponentSpec> {
  const run = startRun(settings, draft);
  const provider = settings.provider;
  if (!provider) return fallback(settings, run, null, 'no-provider');

  const prompt = buildPrompt(run.input, run.promptDigest, {
    hasNumeralInstruction: settings.hasNumeralInstruction,
    ...(settings.phrases?.bannedPhrases ? { bannedPhrases: settings.phrases.bannedPhrases } : {}),
  });
  const key = specCacheKey(prompt, provider);
  const found = await findSpec(settings, run, provider, prompt, key);
  if ('failed' in found) return fallback(settings, run, key, found.failed, found.details);

  const reconciled = shapeForShopper(settings, run, found.spec);
  const { usage, ...seen } = found.details;
  const details = { ...seen, violations: reconciled.violations, ...(usage ? { usage } : {}) };
  if (!reconciled.isUsable) return fallback(settings, run, key, 'unusable-on-serve', details);

  const finishedAt = settings.now();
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
    ...(run.hasExplicitLocale ? { locale: run.digest.locale } : {}),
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
  const startedAt = settings.now();
  const input = parseTrackingInput(draft);
  const hasExplicitLocale = draft.context?.locale !== undefined;
  const digest = buildDigest(input);
  const promptDigest = settings.generation === 'cohort' ? toCohortDigest(digest) : digest;
  return { input, digest, promptDigest, hasExplicitLocale, startedAt };
}

async function findSpec(
  settings: Settings,
  run: Run,
  provider: ComponentProvider,
  prompt: PromptPair,
  key: string,
): Promise<Found> {
  const read = await readCache(settings, key);
  if (read.entry) {
    settings.unusableUntil.delete(key);
    const details = { calledModel: false, cache: read.outcome };
    return { spec: read.entry.spec, generatedAt: read.entry.generatedAt, source: 'cache', details };
  }

  if (!settings.waitForModel) {
    if (read.outcome === 'miss') fillInBackground(settings, run, provider, prompt, key);
    return { failed: 'not-cached', details: { calledModel: false, cache: read.outcome } };
  }

  const cooled = activeUnusableCooldown(settings, key);
  if (cooled) {
    return {
      failed: 'unusable-on-serve',
      details: { calledModel: false, cache: read.outcome, violations: [...cooled.violations] },
    };
  }

  const calledModel = !settings.inFlight.has(key);
  let call: ModelCall;
  try {
    call = await sharedCall(
      settings,
      key,
      async () => {
        const answered = await askModel(settings, provider, prompt);
        if (!answered.spec) return answered;
        const cacheability = checkSpecCacheability(settings, run, answered.spec);
        if (cacheability.isCacheable) {
          settings.unusableUntil.delete(key);
        } else {
          noteUnusableCooldown(settings, key, cacheability.violations);
        }
        return { ...answered, isCacheable: cacheability.isCacheable };
      },
      ({ spec, generatedAt, isCacheable }) =>
        spec && isCacheable && storeInBackground(settings, key, { spec, generatedAt }),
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
    generatedAt: settings.now(),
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
  run: Run,
  provider: ComponentProvider,
  prompt: PromptPair,
  key: string,
): void {
  if (settings.inFlight.has(key) || activeUnusableCooldown(settings, key) !== undefined) return;

  const startedAt = settings.now();
  const finished = (
    source: SpecSource,
    details: Pick<GenerationEvent, 'cache' | 'error' | 'usage' | 'degradedReason' | 'violations'>,
  ) =>
    report(settings, {
      key,
      source,
      elapsedMs: settings.now() - startedAt,
      calledModel: true,
      ...details,
      background: true,
    });

  const askAndStore = async (): Promise<ModelCall> => {
    const call = await askModel(settings, provider, prompt);
    if (!call.spec) return call;
    const cacheability = checkCohortCacheability(call.spec, run.input, settings.phrases);
    if (!cacheability.isCacheable) {
      noteUnusableCooldown(settings, key, cacheability.violations);
      return { ...call, unusableViolations: cacheability.violations };
    }
    settings.unusableUntil.delete(key);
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
      } else if (call.unusableViolations) {
        finished('fallback', {
          violations: call.unusableViolations,
          ...usage,
          degradedReason: 'unusable-on-serve',
        });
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
    return reconcileSpec(
      spec,
      run.input,
      run.digest,
      new Map<string, string>(),
      run.digest,
      settings.phrases,
    );
  }
  const fitted = fitCohortSpec(spec, run.input, run.digest, settings.rank);
  return reconcileSpec(
    fitted.spec,
    run.input,
    run.digest,
    fitted.ourReasons,
    run.promptDigest,
    settings.phrases,
  );
}

function fallback(
  settings: Settings,
  run: Run,
  key: string | null,
  degradedReason: DegradedReason,
  details: EventDetails = { calledModel: false },
): ComponentSpec {
  const finishedAt = settings.now();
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
    ...(run.hasExplicitLocale ? { locale: run.digest.locale } : {}),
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
