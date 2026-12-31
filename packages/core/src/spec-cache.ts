import { createHash } from 'node:crypto';
import { z } from 'zod';
import { SPEC_VERSION, generatedSpecSchema } from './component-spec.js';
import type { PromptPair } from './model-prompt.js';

export const cachedSpecSchema = z.object({
  spec: generatedSpecSchema,
  generatedAt: z.number(),
});

export type CachedSpec = z.infer<typeof cachedSpecSchema>;

export interface SpecCache {
  get(key: string): Promise<CachedSpec | undefined>;
  set(key: string, cached: CachedSpec): Promise<void>;
  delete?(key: string): Promise<void>;
}

export interface MemorySpecCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  sweepIntervalMs?: number;
  now?: () => number;
}

const MAX_TIMER_DELAY_MS = 2_147_483_647;

export function assertFiniteAtLeastZero(name: string, value: number): void {
  if (Number.isFinite(value) && value >= 0) return;

  const hint = Number.isNaN(value)
    ? ' (a common cause is Number() on an environment variable that is not set)'
    : '';
  const received = typeof value === 'string' ? JSON.stringify(value) : value;
  throw new RangeError(
    `${name} must be a finite number of at least 0, received ${received}${hint}`,
  );
}

function assertPositiveTimerDelay(name: string, value: number): void {
  if (Number.isFinite(value) && value > 0 && value <= MAX_TIMER_DELAY_MS) return;

  const hint = Number.isNaN(value)
    ? ' (a common cause is Number() on an environment variable that is not set)'
    : '';
  const received = typeof value === 'string' ? JSON.stringify(value) : value;
  throw new RangeError(
    `${name} must be a finite number greater than 0 and at most ${MAX_TIMER_DELAY_MS}, received ${received}${hint}`,
  );
}

interface CacheEntry {
  cached: CachedSpec;
  expiresAt: number;
}

export function createMemorySpecCache(options: MemorySpecCacheOptions = {}): SpecCache {
  const ttlMs = options.ttlMs ?? 60_000;
  const maxEntries = options.maxEntries ?? 10_000;
  const sweepIntervalMs = options.sweepIntervalMs;

  assertFiniteAtLeastZero('ttlMs', ttlMs);
  assertFiniteAtLeastZero('maxEntries', maxEntries);
  if (!Number.isSafeInteger(maxEntries)) {
    throw new RangeError(`maxEntries must be a whole number, received ${maxEntries}`);
  }
  if (sweepIntervalMs !== undefined) {
    assertPositiveTimerDelay('sweepIntervalMs', sweepIntervalMs);
  }

  const now = options.now ?? Date.now;
  const entries = new Map<string, CacheEntry>();
  let sweepTimer: ReturnType<typeof setInterval> | undefined;
  let nextExpiryAt = Number.POSITIVE_INFINITY;

  function stopSweepTimer(): void {
    if (sweepTimer === undefined) return;
    clearInterval(sweepTimer);
    sweepTimer = undefined;
  }

  function sweepExpired(currentTime: number): void {
    if (currentTime < nextExpiryAt) return;
    let earliest = Number.POSITIVE_INFINITY;
    for (const [existingKey, entry] of entries) {
      if (entry.expiresAt <= currentTime) {
        entries.delete(existingKey);
      } else if (entry.expiresAt < earliest) {
        earliest = entry.expiresAt;
      }
    }
    nextExpiryAt = earliest;
    if (entries.size === 0) stopSweepTimer();
  }

  function ensureSweepTimer(): void {
    if (sweepIntervalMs === undefined || sweepTimer !== undefined || entries.size === 0) return;
    sweepTimer = setInterval(() => {
      sweepExpired(now());
    }, sweepIntervalMs);
    sweepTimer.unref?.();
  }

  return {
    async get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;

      const isExpired = entry.expiresAt <= now();
      entries.delete(key);
      if (isExpired) {
        if (entries.size === 0) {
          nextExpiryAt = Number.POSITIVE_INFINITY;
          stopSweepTimer();
        }
        return undefined;
      }
      entries.set(key, entry);
      return entry.cached;
    },

    async set(key, cached) {
      const currentTime = now();
      entries.delete(key);
      if (entries.size >= maxEntries) sweepExpired(currentTime);

      const expiresAt = currentTime + ttlMs;
      entries.set(key, { cached, expiresAt });
      if (expiresAt < nextExpiryAt) nextExpiryAt = expiresAt;

      for (const oldest of entries.keys()) {
        if (entries.size <= maxEntries) break;
        entries.delete(oldest);
      }
      if (entries.size === 0) {
        nextExpiryAt = Number.POSITIVE_INFINITY;
        stopSweepTimer();
      } else {
        ensureSweepTimer();
      }
    },

    async delete(key) {
      entries.delete(key);
      if (entries.size === 0) {
        nextExpiryAt = Number.POSITIVE_INFINITY;
        stopSweepTimer();
      }
    },
  };
}

const nullStores = new WeakSet<SpecCache>();

export function createNullSpecCache(): SpecCache {
  const store: SpecCache = { get: async () => undefined, set: async () => {} };
  nullStores.add(store);
  return store;
}

export function isNullSpecCache(cache: SpecCache): boolean {
  return nullStores.has(cache);
}

export function specCacheKey(
  prompt: PromptPair,
  provider: { name: string; model: string },
): string {
  const material = JSON.stringify([
    SPEC_VERSION,
    provider.name,
    provider.model,
    prompt.system,
    prompt.user,
  ]);

  return createHash('sha256').update(material).digest('hex').slice(0, 32);
}
