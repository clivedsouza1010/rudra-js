import { describe, expect, it, vi } from 'vitest';
import {
  TimeoutError,
  createComponentGenerator,
  type ComponentGeneratorOptions,
  type GenerationEvent,
} from './component-generator.js';
import type { Block, GeneratedSpec } from './component-spec.js';
import type { ComponentProvider } from './provider.js';
import {
  createMemorySpecCache,
  createNullSpecCache,
  specCacheKey,
  type SpecCache,
} from './spec-cache.js';
import type { TrackingInputDraft } from './tracking-input.js';

const product = (sku: string, overrides: Record<string, unknown> = {}) => ({
  sku,
  title: `Product ${sku}`,
  category: 'Trail Running',
  price: 100,
  ...overrides,
});

const payload = (overrides: Partial<TrackingInputDraft> = {}): TrackingInputDraft => ({
  user: { id: 'shopper-1' },
  context: { surface: 'pdp' },
  candidates: [product('TR-101'), product('TR-102')],
  ...overrides,
});

const modelSpec = (skus: string[]): GeneratedSpec => ({
  tone: 'neutral',
  headline: 'Picked for you',
  subheadline: null,
  blocks: [
    {
      kind: 'grid',
      title: null,
      columns: 2,
      items: skus.map((sku) => ({
        sku,
        basis: 'popular' as const,
        reason: 'A dependable pick',
        badge: null,
        emphasis: 'normal' as const,
      })),
    },
  ],
  rationale: 'Test fixture.',
});

function countingProvider(spec: GeneratedSpec = modelSpec(['TR-101'])) {
  let calls = 0;
  const provider: ComponentProvider = {
    name: 'test',
    model: 'test-model',
    generate: async () => {
      calls += 1;
      return { spec, usage: { inputTokens: 10, outputTokens: 5 } };
    },
  };
  return {
    provider,
    get calls() {
      return calls;
    },
  };
}

const providerAdvancingClock = (milliseconds: number): ComponentProvider => ({
  name: 'measured',
  model: 'measured-model',
  generate: async () => {
    vi.advanceTimersByTime(milliseconds);
    return { spec: modelSpec(['TR-101']) };
  },
});

const hangingProvider = (): ComponentProvider => ({
  name: 'slow',
  model: 'slow-model',
  generate: () => new Promise(() => {}),
});

const abortingProvider = (): ComponentProvider => ({
  name: 'obedient',
  model: 'obedient-model',
  generate: ({ signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    }),
});

const throwingProvider = (error: Error = new Error('upstream is down')): ComponentProvider => ({
  name: 'broken',
  model: 'broken-model',
  generate: async () => {
    throw error;
  },
});

const respondingWith = (spec: unknown): ComponentProvider => ({
  name: 'odd',
  model: 'odd-model',
  generate: async () => ({ spec: spec as GeneratedSpec }),
});

const placedSkus = (spec: { blocks: GeneratedSpec['blocks'] }): string[] =>
  spec.blocks.flatMap((block) =>
    block.kind === 'grid' || block.kind === 'carousel' ? block.items.map((item) => item.sku) : [],
  );

const bundleIdOf = (spec: { blocks: GeneratedSpec['blocks'] }): string | null => {
  for (const block of spec.blocks) {
    if (block.kind === 'bundle') return block.bundleId;
  }
  return null;
};

const reasonOn = (spec: { blocks: GeneratedSpec['blocks'] }): string | null => {
  for (const block of spec.blocks) {
    if (block.kind === 'grid') return block.items[0]?.reason ?? null;
  }
  return null;
};

const heroSkuOf = (spec: { blocks: GeneratedSpec['blocks'] }): string | null => {
  for (const block of spec.blocks) {
    if (block.kind === 'hero') return block.sku;
  }
  return null;
};

const heroBlock = (sku: string | null): Block => ({
  kind: 'hero',
  headline: 'Made for long days',
  body: null,
  sku,
  ctaLabel: null,
});

const gridBlock = (skus: string[]): Block => ({
  kind: 'grid',
  title: null,
  columns: 2,
  items: skus.map((sku) => ({
    sku,
    basis: 'popular' as const,
    reason: null,
    badge: null,
    emphasis: 'normal' as const,
  })),
});

const bundleBlock: Block = {
  kind: 'bundle',
  title: 'Get set up',
  body: null,
  ctaLabel: null,
  bundleId: null,
};

const specOf = (blocks: Block[]): GeneratedSpec => ({
  tone: 'neutral',
  headline: 'Picked for you',
  subheadline: null,
  blocks,
  rationale: 'Test fixture.',
});

const generatorWith = (options: ComponentGeneratorOptions = {}) =>
  createComponentGenerator({ cache: createNullSpecCache(), ...options });

describe('always returns something renderable', () => {
  it.each([
    ['there is no provider', {}],
    ['the provider throws', { provider: throwingProvider() }],
    ['the provider never answers', { provider: hangingProvider(), modelTimeoutMs: 20 }],
    ['the provider answers with nonsense', { provider: respondingWith({ not: 'a spec' }) }],
    ['the provider answers with null', { provider: respondingWith(null) }],
    [
      'the provider names only products that do not exist',
      { provider: respondingWith(modelSpec(['GHOST-1'])), generation: 'per-shopper' as const },
    ],
  ])('falls back to the deterministic component when %s', async (_label, options) => {
    const spec = await generatorWith(options).generate(payload());

    expect(spec.source).toBe('fallback');
    expect(spec.blocks.length).toBeGreaterThan(0);
    expect(spec.degradedReason).toBeTruthy();
  });

  it('names a different reason for each way of failing', async () => {
    const reasonFor = async (options: ComponentGeneratorOptions) =>
      (await generatorWith(options).generate(payload())).degradedReason;

    expect(await reasonFor({})).toBe('no-provider');
    expect(await reasonFor({ provider: throwingProvider() })).toBe('provider-error');
    expect(await reasonFor({ provider: hangingProvider(), modelTimeoutMs: 20 })).toBe('timeout');
    expect(await reasonFor({ provider: respondingWith({ bad: true }) })).toBe('invalid-generation');
    expect(
      await reasonFor({
        provider: respondingWith(modelSpec(['GHOST-1'])),
        generation: 'per-shopper',
      }),
    ).toBe('unusable-on-serve');
  });

  it('rejects only for a malformed payload, which is a caller bug', async () => {
    await expect(generatorWith().generate({ user: { id: '' } } as never)).rejects.toThrow();
  });

  it('serves the model when it answers properly', async () => {
    const spec = await generatorWith({ provider: countingProvider().provider }).generate(payload());

    expect(spec.source).toBe('llm');
    expect(spec.degradedReason).toBeUndefined();
  });
});

describe('the deadline', () => {
  it('does not wait longer than it was given', async () => {
    const startedAt = Date.now();

    await generatorWith({ provider: hangingProvider(), modelTimeoutMs: 30 }).generate(payload());

    expect(Date.now() - startedAt).toBeLessThan(500);
  });

  it('calls a timeout a timeout, even when the provider stops on its own', async () => {
    const events: GenerationEvent[] = [];
    const spec = await generatorWith({
      provider: abortingProvider(),
      modelTimeoutMs: 20,
      onEvent: (event) => events.push(event),
    }).generate(payload());

    expect(spec.degradedReason).toBe('timeout');
    expect(events.map((event) => event.degradedReason)).toEqual(['timeout']);
  });

  it('gives a waiting page 1.5 seconds by default', async () => {
    vi.useFakeTimers();
    try {
      let settled = false;
      const pending = generatorWith({ provider: hangingProvider() })
        .generate(payload())
        .finally(() => (settled = true));

      await vi.advanceTimersByTimeAsync(1_499);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect((await pending).degradedReason).toBe('timeout');
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells the provider to stop, rather than only ignoring it', async () => {
    let seen: AbortSignal | undefined;
    const provider: ComponentProvider = {
      name: 'watcher',
      model: 'watcher-model',
      generate: ({ signal }) => {
        seen = signal;
        return new Promise(() => {});
      },
    };

    await generatorWith({ provider, modelTimeoutMs: 20 }).generate(payload());

    expect(seen?.aborted).toBe(true);
  });
});

describe('the cache', () => {
  it('asks the model once, then serves the same shopper from the cache', async () => {
    const counted = countingProvider();
    const generator = createComponentGenerator({
      provider: counted.provider,
      cache: createMemorySpecCache(),
    });

    const first = await generator.generate(payload());
    const second = await generator.generate(payload());

    expect(counted.calls).toBe(1);
    expect(first.source).toBe('llm');
    expect(second.source).toBe('cache');
  });

  it('asks again for a different shopper', async () => {
    const counted = countingProvider();
    const generator = createComponentGenerator({
      provider: counted.provider,
      cache: createMemorySpecCache(),
    });

    await generator.generate(payload({ user: { id: 'a' } }));
    await generator.generate(payload({ user: { id: 'b', segment: 'endurance' } }));

    expect(counted.calls).toBe(2);
  });

  it('keys the cache on the exact prompt it sends the model', async () => {
    const sent: Array<{ system: string; user: string }> = [];
    const provider: ComponentProvider = {
      name: 'recording',
      model: 'recording-model',
      generate: async ({ system, user }) => {
        sent.push({ system, user });
        return { spec: modelSpec(['TR-101']) };
      },
    };
    const keys: Array<string | null> = [];
    const generator = createComponentGenerator({
      provider,
      cache: createMemorySpecCache(),
      onEvent: (event) => keys.push(event.key),
    });

    await generator.generate(payload({ signals: { recentSearches: ['maternity leggings'] } }));

    expect(sent).toHaveLength(1);
    expect(keys).toEqual([specCacheKey(sent[0]!, provider)]);
  });

  it('serves a second shopper whose prompt matches from the cache, even per shopper', async () => {
    const counted = countingProvider();
    const generator = createComponentGenerator({
      provider: counted.provider,
      cache: createMemorySpecCache(),
      generation: 'per-shopper',
    });

    await generator.generate(payload({ user: { id: 'a' } }));
    const second = await generator.generate(payload({ user: { id: 'b' } }));

    expect(second.source).toBe('cache');
    expect(counted.calls).toBe(1);
  });

  it('asks the model again once a product sells out, and never shows it', async () => {
    const counted = countingProvider(modelSpec(['TR-101', 'TR-102']));
    const generator = createComponentGenerator({
      provider: counted.provider,
      cache: createMemorySpecCache(),
    });

    const before = await generator.generate(payload());
    const after = await generator.generate(
      payload({ candidates: [product('TR-101', { isInStock: false }), product('TR-102')] }),
    );

    expect(placedSkus(before)).toContain('TR-101');
    expect(placedSkus(after)).toEqual(['TR-102']);
    expect(after.source).toBe('llm');
    expect(counted.calls).toBe(2);
  });

  it('asks the model again once a product is back in stock, and shows it', async () => {
    const counted = countingProvider(modelSpec(['TR-101', 'TR-102']));
    const generator = createComponentGenerator({
      provider: counted.provider,
      cache: createMemorySpecCache(),
    });

    const soldOut = await generator.generate(
      payload({ candidates: [product('TR-101', { isInStock: false }), product('TR-102')] }),
    );
    const restocked = await generator.generate(payload());

    expect(placedSkus(soldOut)).not.toContain('TR-101');
    expect(placedSkus(restocked)).toContain('TR-101');
    expect(restocked.source).toBe('llm');
    expect(counted.calls).toBe(2);
  });

  it('falls back when a cached spec has nothing left this shopper can see', async () => {
    const counted = countingProvider(modelSpec(['TR-101']));
    const generator = createComponentGenerator({
      provider: counted.provider,
      cache: createMemorySpecCache(),
    });

    const liked = { likes: [{ sku: 'TR-101' }] };
    await generator.generate(payload({ signals: liked }));
    const after = await generator.generate(
      payload({
        user: { id: 'shopper-2' },
        signals: { ...liked, cart: [{ sku: 'TR-101' }, { sku: 'TR-102' }] },
      }),
    );

    expect(counted.calls).toBe(1);
    expect(after.source).toBe('fallback');
    expect(after.degradedReason).toBe('unusable-on-serve');
  });

  it.each([
    [
      'a store that hangs on write',
      { get: async () => undefined, set: () => new Promise<void>(() => {}) },
    ],
    [
      'a store that throws synchronously on write',
      {
        get: async () => undefined,
        set: () => {
          throw new Error('cannot serialise');
        },
      },
    ],
    [
      'a store returning an entry of the wrong shape',
      {
        get: async () => ({ tone: 'neutral', headline: 'H', blocks: 'not-an-array' }),
        set: async () => {},
      },
    ],
  ])('still renders against %s', async (_label, brokenCache) => {
    const generator = createComponentGenerator({
      provider: countingProvider().provider,
      cache: brokenCache as never,
      cacheTimeoutMs: 20,
    });

    await expect(generator.generate(payload())).resolves.toMatchObject({ source: 'llm' });
  });

  it('never serves a cached product the shopper has since disliked', async () => {
    const counted = countingProvider(modelSpec(['TR-101', 'TR-102']));
    const generator = createComponentGenerator({
      provider: counted.provider,
      cache: createMemorySpecCache(),
    });

    await generator.generate(payload());
    const after = await generator.generate(payload({ signals: { dislikes: [{ sku: 'TR-101' }] } }));

    expect(placedSkus(after)).not.toContain('TR-101');
  });

  it('generates rather than failing when the store is broken', async () => {
    const counted = countingProvider();
    const brokenCache = {
      get: async () => {
        throw new Error('redis is down');
      },
      set: async () => {
        throw new Error('redis is down');
      },
    };

    const spec = await createComponentGenerator({
      provider: counted.provider,
      cache: brokenCache,
    }).generate(payload());

    expect(spec.source).toBe('llm');
  });

  it('does not wait forever on a store that hangs', async () => {
    const hangingCache = { get: () => new Promise<undefined>(() => {}), set: async () => {} };
    const startedAt = Date.now();

    const spec = await createComponentGenerator({
      provider: countingProvider().provider,
      cache: hangingCache,
      cacheTimeoutMs: 20,
    }).generate(payload());

    expect(spec.source).toBe('llm');
    expect(Date.now() - startedAt).toBeLessThan(500);
  });

  it('hands the write to waitUntil, and keeps it open until the store has the answer', async () => {
    const store = createMemorySpecCache();
    let release!: () => void;
    const writeHeld = new Promise<void>((resolve) => (release = resolve));
    const running: Promise<unknown>[] = [];
    const generator = createComponentGenerator({
      provider: countingProvider().provider,
      cache: {
        get: (key) => store.get(key),
        set: async (key, cached) => {
          await writeHeld;
          await store.set(key, cached);
        },
      },
      waitUntil: (work) => running.push(work),
    });

    const first = await generator.generate(payload());
    let workDone = false;
    void running[0]?.then(() => (workDone = true));
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(first.source).toBe('llm');
    expect(running).toHaveLength(1);
    expect(workDone).toBe(false);

    release();
    await running[0];
    expect((await generator.generate(payload())).source).toBe('cache');
  });

  it('lets waitUntil go after 5 seconds when the store never finishes the write', async () => {
    vi.useFakeTimers();
    try {
      const running: Promise<unknown>[] = [];
      const generator = createComponentGenerator({
        provider: countingProvider().provider,
        cache: { get: async () => undefined, set: () => new Promise<void>(() => {}) },
        waitUntil: (work) => running.push(work),
      });

      await generator.generate(payload());
      let workDone = false;
      void running[0]?.then(() => (workDone = true));
      await vi.advanceTimersByTimeAsync(4_999);
      expect(workDone).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(workDone).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('concurrent requests for the same shopper', () => {
  it('ask the model once, not once each', async () => {
    let calls = 0;
    const provider: ComponentProvider = {
      name: 'slow',
      model: 'slow-model',
      generate: async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 30));
        return { spec: modelSpec(['TR-101']) };
      },
    };
    const generator = createComponentGenerator({ provider, cache: createMemorySpecCache() });

    const results = await Promise.all(
      Array.from({ length: 8 }, () => generator.generate(payload())),
    );

    expect(calls).toBe(1);
    expect(results.every((spec) => spec.source === 'llm')).toBe(true);
  });

  it('lets the next request try again after a failure', async () => {
    let calls = 0;
    const provider: ComponentProvider = {
      name: 'flaky',
      model: 'flaky-model',
      generate: async () => {
        calls += 1;
        if (calls === 1) throw new Error('first attempt fails');
        return { spec: modelSpec(['TR-101']) };
      },
    };
    const generator = createComponentGenerator({ provider, cache: createMemorySpecCache() });

    const first = await generator.generate(payload());
    const second = await generator.generate(payload());

    expect(first.source).toBe('fallback');
    expect(second.source).toBe('llm');
  });

  it('shares the answer with a request that misses while the store is still writing it', async () => {
    vi.useFakeTimers();
    try {
      const counting = countingProvider();
      const events: GenerationEvent[] = [];
      const store = createMemorySpecCache();
      let release!: () => void;
      const writeHeld = new Promise<void>((resolve) => (release = resolve));
      const generator = createComponentGenerator({
        provider: counting.provider,
        cache: {
          get: (key) => store.get(key),
          set: async (key, cached) => {
            await writeHeld;
            await store.set(key, cached);
          },
        },
        onEvent: (event) => events.push(event),
      });

      const first = await generator.generate(payload());
      await vi.advanceTimersByTimeAsync(2_000);
      const second = await generator.generate(payload());
      release();

      expect(first.source).toBe('llm');
      expect(second.source).toBe('llm');
      expect(second.generatedAt).toBe(first.generatedAt);
      expect(counting.calls).toBe(1);
      expect(events.map((event) => event.calledModel)).toEqual([true, false]);
      expect(events[1]?.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks again once a write that never finishes is given up after 5 seconds', async () => {
    vi.useFakeTimers();
    try {
      const counting = countingProvider();
      const generator = createComponentGenerator({
        provider: counting.provider,
        cache: { get: async () => undefined, set: () => new Promise<void>(() => {}) },
      });

      await generator.generate(payload());
      await vi.advanceTimersByTimeAsync(4_999);
      await generator.generate(payload());
      expect(counting.calls).toBe(1);

      await vi.advanceTimersByTimeAsync(1);
      await generator.generate(payload());
      expect(counting.calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks again after an answer that does not parse', async () => {
    let calls = 0;
    const generator = createComponentGenerator({
      provider: {
        name: 'odd',
        model: 'odd-model',
        generate: async () => {
          calls += 1;
          return { spec: { bad: true } as unknown as GeneratedSpec };
        },
      },
      cache: createMemorySpecCache(),
    });

    await generator.generate(payload());
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await generator.generate(payload());

    expect(second.degradedReason).toBe('invalid-generation');
    expect(calls).toBe(2);
  });

  it('asks again after a write that fails', async () => {
    const counting = countingProvider();
    const generator = createComponentGenerator({
      provider: counting.provider,
      cache: {
        get: async () => undefined,
        set: async () => {
          throw new Error('store is down');
        },
      },
    });

    await generator.generate(payload());
    await new Promise((resolve) => setTimeout(resolve, 0));
    await generator.generate(payload());

    expect(counting.calls).toBe(2);
  });
});

describe('concurrent requests for two different shoppers', () => {
  it('ask the model once each, not once between them', async () => {
    let calls = 0;
    const provider: ComponentProvider = {
      name: 'slow',
      model: 'slow-model',
      generate: async ({ user }) => {
        calls += 1;
        const category = user.includes('"Tents"') ? 'Tents' : 'Backpacks';
        await new Promise((resolve) => setTimeout(resolve, 30));
        return { spec: { ...modelSpec(['TR-101']), headline: `Made for ${category}` } };
      },
    };
    const generator = createComponentGenerator({ provider, cache: createMemorySpecCache() });

    const [tents, backpacks] = await Promise.all([
      generator.generate(payload({ context: { surface: 'pdp', currentCategory: 'Tents' } })),
      generator.generate(payload({ context: { surface: 'pdp', currentCategory: 'Backpacks' } })),
    ]);

    expect(calls).toBe(2);
    expect(tents.headline).toBe('Made for Tents');
    expect(backpacks.headline).toBe('Made for Backpacks');
  });
});

describe('provenance', () => {
  it('records which model answered', async () => {
    const spec = await generatorWith({ provider: countingProvider().provider }).generate(payload());

    expect(spec.provider).toBe('test');
    expect(spec.model).toBe('test-model');
    expect(spec.specVersion).toBe('1');
    expect(spec.slot).toBe('recommendations');
  });

  it('records no model on the deterministic path', async () => {
    const spec = await generatorWith().generate(payload());

    expect(spec.provider).toBeNull();
    expect(spec.model).toBeNull();
  });

  it('reports how long it actually took', async () => {
    const slow: ComponentProvider = {
      name: 'slow',
      model: 'slow-model',
      generate: async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return { spec: modelSpec(['TR-101']) };
      },
    };

    const before = Date.now();
    const spec = await generatorWith({ provider: slow }).generate(payload());
    const after = Date.now();

    expect(spec.latencyMs).toBeGreaterThanOrEqual(35);
    expect(spec.generatedAt).toBeGreaterThanOrEqual(before + 35);
    expect(spec.generatedAt).toBeLessThanOrEqual(after);
  });
});

describe('what it reports', () => {
  const collect = async (options: ComponentGeneratorOptions, runs = 1) => {
    const events: GenerationEvent[] = [];
    const generator = createComponentGenerator({
      cache: createMemorySpecCache(),
      onEvent: (event) => events.push(event),
      ...options,
    });
    // eslint-disable-next-line no-await-in-loop
    for (let run = 0; run < runs; run += 1) await generator.generate(payload());
    return events;
  };

  it.each([
    ['a generation', { provider: countingProvider().provider }, 1],
    ['a fallback', { provider: throwingProvider() }, 1],
    ['no provider at all', {}, 1],
    ['two runs, one cached', { provider: countingProvider().provider }, 2],
  ])('reports exactly one event for %s', async (_label, options, runs) => {
    expect(await collect(options, runs)).toHaveLength(runs);
  });

  it('reports what a generation cost, and that it was a real model call', async () => {
    const [event] = await collect({ provider: countingProvider().provider });

    expect(event).toMatchObject({ source: 'llm', calledModel: true, usage: { inputTokens: 10 } });
  });

  it('reports the fields of a served generation in a fixed order', async () => {
    const [event] = await collect({ provider: countingProvider().provider });

    expect(Object.keys(event ?? {})).toEqual([
      'key',
      'source',
      'elapsedMs',
      'calledModel',
      'cache',
      'violations',
      'usage',
    ]);
  });

  it('does not count a cache hit as a model call', async () => {
    const events = await collect({ provider: countingProvider().provider }, 2);

    expect(events[1]).toMatchObject({ source: 'cache', calledModel: false });
  });

  it('still counts the model call when the answer turns out unusable', async () => {
    const [event] = await collect({
      provider: respondingWith(modelSpec(['GHOST-1'])),
      generation: 'per-shopper',
    });

    expect(event).toMatchObject({
      source: 'fallback',
      degradedReason: 'unusable-on-serve',
      calledModel: true,
    });
    expect(event?.violations).toContain('unknown-sku:GHOST-1');
  });

  it.each([
    ['the provider errors', { provider: throwingProvider() }, 'provider-error'],
    ['the deadline fires', { provider: hangingProvider(), modelTimeoutMs: 20 }, 'timeout'],
    [
      'the provider stops when told',
      { provider: abortingProvider(), modelTimeoutMs: 20 },
      'timeout',
    ],
    [
      'the answer does not parse',
      { provider: respondingWith({ not: 'a spec' }) },
      'invalid-generation',
    ],
  ])('counts the model call when %s', async (_label, options, degradedReason) => {
    const [event] = await collect(options);

    expect(event).toMatchObject({
      source: 'fallback',
      calledModel: true,
      cache: 'miss',
      degradedReason,
    });
  });

  it('reports what an unparseable answer cost', async () => {
    const [event] = await collect({
      provider: {
        name: 'odd',
        model: 'odd-model',
        generate: async () => ({
          spec: { not: 'a spec' } as unknown as GeneratedSpec,
          usage: { inputTokens: 11, outputTokens: 3 },
        }),
      },
    });

    expect(event).toMatchObject({
      degradedReason: 'invalid-generation',
      calledModel: true,
      usage: { inputTokens: 11, outputTokens: 3 },
    });
  });

  it('counts one model call when eight requests share a generation that fails', async () => {
    const events: GenerationEvent[] = [];
    const generator = createComponentGenerator({
      cache: createNullSpecCache(),
      onEvent: (event) => events.push(event),
      provider: {
        name: 'broken',
        model: 'broken-model',
        generate: async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          throw new Error('upstream is down');
        },
      },
    });

    await Promise.all(Array.from({ length: 8 }, () => generator.generate(payload())));

    expect(events).toHaveLength(8);
    expect(events.filter((event) => event.calledModel)).toHaveLength(1);
    expect(events.every((event) => event.degradedReason === 'provider-error')).toBe(true);
  });

  it('reports what reconciliation removed', async () => {
    const [event] = await collect({
      provider: respondingWith(modelSpec(['TR-101', 'GHOST-1'])),
      generation: 'per-shopper',
    });

    expect(event?.violations).toContain('unknown-sku:GHOST-1');
  });

  it('counts one model call when eight requests share one generation', async () => {
    const events: GenerationEvent[] = [];
    const provider: ComponentProvider = {
      name: 'slow',
      model: 'slow-model',
      generate: async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        return { spec: modelSpec(['TR-101']), usage: { outputTokens: 7 } };
      },
    };
    const generator = createComponentGenerator({
      provider,
      cache: createMemorySpecCache(),
      onEvent: (event) => events.push(event),
    });

    await Promise.all(Array.from({ length: 8 }, () => generator.generate(payload())));

    expect(events).toHaveLength(8);
    expect(events.filter((event) => event.calledModel)).toHaveLength(1);
  });

  it('hands over the error the provider threw', async () => {
    const failure = new Error('upstream is down');
    const [event] = await collect({ provider: throwingProvider(failure) });

    expect(event?.degradedReason).toBe('provider-error');
    expect(event?.error).toBe(failure);
  });

  it('hands over the deadline itself when the model ran out of time', async () => {
    const [event] = await collect({ provider: hangingProvider(), modelTimeoutMs: 20 });

    expect(event?.degradedReason).toBe('timeout');
    expect(event?.error).toBeInstanceOf(TimeoutError);
  });

  it('reports a store that throws on read as a cache error, and still serves the model', async () => {
    const brokenCache: SpecCache = {
      get: async () => {
        throw new Error('redis is down');
      },
      set: async () => {},
    };

    const [event] = await collect({ provider: countingProvider().provider, cache: brokenCache });

    expect(event).toMatchObject({ source: 'llm', cache: 'error' });
  });

  it('reports a store that hangs on read as a cache timeout', async () => {
    const hangingCache: SpecCache = { get: () => new Promise(() => {}), set: async () => {} };

    const [event] = await collect({
      provider: countingProvider().provider,
      cache: hangingCache,
      cacheTimeoutMs: 20,
    });

    expect(event).toMatchObject({ source: 'llm', cache: 'timeout' });
  });

  it('reports an entry of the wrong shape as a cache miss', async () => {
    const staleCache = {
      get: async () => ({ tone: 'neutral', headline: 'H', blocks: 'not-an-array' }),
      set: async () => {},
    };

    const [event] = await collect({
      provider: countingProvider().provider,
      cache: staleCache as never,
    });

    expect(event).toMatchObject({ source: 'llm', cache: 'miss' });
  });

  it('reports an entry with extra fields from the store as a cache hit', async () => {
    const entry = { spec: modelSpec(['TR-101']), generatedAt: 1, storedAt: 2 };
    const taggedCache: SpecCache = { get: async () => entry, set: async () => {} };

    const [event] = await collect({ provider: countingProvider().provider, cache: taggedCache });

    expect(event).toMatchObject({ source: 'cache', cache: 'hit' });
  });

  it('reports a cache hit when a valid entry was served', async () => {
    const events = await collect({ provider: countingProvider().provider }, 2);

    expect(events.map((event) => event.cache)).toEqual(['miss', 'hit']);
  });

  it('survives a reporting hook that throws', async () => {
    const generator = createComponentGenerator({
      provider: countingProvider().provider,
      cache: createNullSpecCache(),
      onEvent: () => {
        throw new Error('metrics pipeline is down');
      },
    });

    await expect(generator.generate(payload())).resolves.toMatchObject({ source: 'llm' });
  });
});

describe('when the component was generated', () => {
  it('reports the original moment on a cache hit, not the moment it was served', async () => {
    const generator = createComponentGenerator({
      provider: countingProvider().provider,
      cache: createMemorySpecCache(),
    });

    const first = await generator.generate(payload());
    await new Promise((resolve) => setTimeout(resolve, 60));
    const cached = await generator.generate(payload());

    expect(cached.source).toBe('cache');
    expect(cached.generatedAt).toBe(first.generatedAt);
  });

  it('still reports the real time spent serving it, so a hit is quicker than the miss', async () => {
    vi.useFakeTimers();
    try {
      const generator = createComponentGenerator({
        provider: providerAdvancingClock(200),
        cache: createMemorySpecCache(),
      });

      const miss = await generator.generate(payload());
      const hit = await generator.generate(payload());

      expect(miss.source).toBe('llm');
      expect(hit.source).toBe('cache');
      expect(miss.latencyMs).toBeGreaterThanOrEqual(200);
      expect(miss.latencyMs - hit.latencyMs).toBeGreaterThanOrEqual(200);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('with waitForModel: false', () => {
  const offThePage = (options: ComponentGeneratorOptions = {}) => {
    const events: GenerationEvent[] = [];
    const running: Promise<unknown>[] = [];
    const generator = createComponentGenerator({
      cache: createMemorySpecCache(),
      waitForModel: false,
      waitUntil: (work) => running.push(work),
      onEvent: (event) => events.push(event),
      ...options,
    });
    const settle = () => Promise.all(running);
    return { generator, events, running, settle };
  };

  it('renders the fallback on a miss without waiting for the model', async () => {
    const { generator, running } = offThePage({ provider: hangingProvider() });
    const startedAt = Date.now();

    const spec = await generator.generate(payload());

    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(spec).toMatchObject({ source: 'fallback', degradedReason: 'not-cached' });
    expect(running).toHaveLength(1);
  });

  it('serves the next shopper in the cohort what the model wrote behind the first page', async () => {
    const counted = countingProvider();
    const { generator, settle } = offThePage({ provider: counted.provider });

    await generator.generate(payload());
    await settle();
    const next = await generator.generate(payload({ user: { id: 'shopper-2' } }));

    expect(next.source).toBe('cache');
    expect(counted.calls).toBe(1);
  });

  it('starts one call for pages that miss while it runs, not one each', async () => {
    const counted = countingProvider();
    const { generator, running, settle } = offThePage({ provider: counted.provider });

    await Promise.all(Array.from({ length: 8 }, () => generator.generate(payload())));
    await settle();

    expect(counted.calls).toBe(1);
    expect(running).toHaveLength(1);
  });

  it.each([
    [
      'throws',
      {
        get: async () => {
          throw new Error('redis is down');
        },
        set: async () => {},
      },
      'error',
    ],
    ['hangs', { get: () => new Promise<undefined>(() => {}), set: async () => {} }, 'timeout'],
  ])('starts no call when the store %s', async (_label, cache, outcome) => {
    const counted = countingProvider();
    const { generator, events } = offThePage({
      provider: counted.provider,
      cache,
      cacheTimeoutMs: 20,
    });

    const spec = await generator.generate(payload());

    expect(spec.degradedReason).toBe('not-cached');
    expect(counted.calls).toBe(0);
    expect(events).toMatchObject([{ cache: outcome, calledModel: false }]);
  });

  it('reports the page and the call behind it as two events, and counts the call once', async () => {
    const { generator, events, settle } = offThePage({ provider: countingProvider().provider });

    await generator.generate(payload());
    await settle();

    expect(events).toHaveLength(2);
    expect(Object.keys(events[0] ?? {})).toEqual([
      'key',
      'source',
      'elapsedMs',
      'calledModel',
      'cache',
      'degradedReason',
    ]);
    expect(events[0]).toMatchObject({ source: 'fallback', calledModel: false, cache: 'miss' });
    expect(Object.keys(events[1] ?? {})).toEqual([
      'key',
      'source',
      'elapsedMs',
      'calledModel',
      'usage',
      'background',
    ]);
    expect(events[1]).toMatchObject({
      key: events[0]?.key,
      source: 'llm',
      calledModel: true,
      usage: { inputTokens: 10 },
    });
  });

  it.each([
    ['the provider errors', { provider: throwingProvider() }, 'provider-error'],
    ['the model runs out of time', { provider: hangingProvider(), modelTimeoutMs: 20 }, 'timeout'],
    [
      'the answer does not parse',
      { provider: respondingWith({ bad: true }) },
      'invalid-generation',
    ],
  ])(
    'reports a call that fails when %s, and tries again on the next miss',
    async (_label, options, reason) => {
      const { generator, events, running, settle } = offThePage(options);

      await generator.generate(payload());
      await settle();
      await generator.generate(payload());

      expect(events[1]).toMatchObject({
        source: 'fallback',
        calledModel: true,
        degradedReason: reason,
        background: true,
      });
      expect(running).toHaveLength(2);
    },
  );

  it('hands over what the provider threw, and the deadline itself on a timeout', async () => {
    const thrown = new Error('upstream is down');
    const failed = offThePage({ provider: throwingProvider(thrown) });
    const late = offThePage({ provider: hangingProvider(), modelTimeoutMs: 20 });

    await Promise.all([failed.generator.generate(payload()), late.generator.generate(payload())]);
    await Promise.all([failed.settle(), late.settle()]);

    expect(failed.events[1]?.error).toBe(thrown);
    expect(late.events[1]?.error).toBeInstanceOf(TimeoutError);
  });

  it('reports what an unparseable answer cost', async () => {
    const { generator, events, settle } = offThePage({
      provider: {
        name: 'odd',
        model: 'odd-model',
        generate: async () => ({
          spec: { not: 'a spec' } as unknown as GeneratedSpec,
          usage: { inputTokens: 11, outputTokens: 3 },
        }),
      },
    });

    await generator.generate(payload());
    await settle();

    expect(events[1]).toMatchObject({
      degradedReason: 'invalid-generation',
      usage: { inputTokens: 11, outputTokens: 3 },
    });
  });

  it('reports an answer the store refused as a fallback, not as a success', async () => {
    const refused = new Error('READONLY');
    const { generator, events, settle } = offThePage({
      provider: countingProvider().provider,
      cache: {
        get: async () => undefined,
        set: async () => {
          throw refused;
        },
      },
    });

    await generator.generate(payload());
    await settle();

    expect(Object.keys(events[1] ?? {})).toEqual([
      'key',
      'source',
      'elapsedMs',
      'calledModel',
      'cache',
      'error',
      'usage',
      'background',
    ]);
    expect(events[1]).toMatchObject({ source: 'fallback', cache: 'error', error: refused });
  });

  it('lets go of a write the store never finishes, and tries again on the next miss', async () => {
    vi.useFakeTimers();
    try {
      const counted = countingProvider();
      const { generator, events, running } = offThePage({
        provider: counted.provider,
        cache: { get: async () => undefined, set: () => new Promise<void>(() => {}) },
      });

      await generator.generate(payload());
      await vi.advanceTimersByTimeAsync(4_999);
      expect(events).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(events[1]).toMatchObject({ source: 'fallback', cache: 'timeout', background: true });
      expect(events[1]?.error).toBeInstanceOf(TimeoutError);

      await generator.generate(payload());
      expect(running).toHaveLength(2);
      expect(counted.calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the call open until its answer is in the store', async () => {
    const counted = countingProvider();
    const store = createMemorySpecCache();
    let release!: () => void;
    const writeHeld = new Promise<void>((resolve) => (release = resolve));
    let workDone = false;
    const { generator, running } = offThePage({
      provider: counted.provider,
      cache: {
        get: (key) => store.get(key),
        set: async (key, cached) => {
          await writeHeld;
          await store.set(key, cached);
        },
      },
    });

    await generator.generate(payload());
    void running[0]?.then(() => (workDone = true));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await generator.generate(payload());

    expect(workDone).toBe(false);
    expect(counted.calls).toBe(1);

    release();
    await running[0];
    expect((await generator.generate(payload())).source).toBe('cache');
  });

  it('gives the model 30 seconds by default, since no page waits on it', async () => {
    vi.useFakeTimers();
    try {
      const { generator, events } = offThePage({ provider: hangingProvider() });

      await generator.generate(payload());
      await vi.advanceTimersByTimeAsync(29_999);
      expect(events).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(events[1]).toMatchObject({ degradedReason: 'timeout', background: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('still fills the cache when waitUntil throws', async () => {
    let filled!: () => void;
    const backgroundDone = new Promise<void>((resolve) => (filled = resolve));
    const generator = createComponentGenerator({
      provider: countingProvider().provider,
      cache: createMemorySpecCache(),
      waitForModel: false,
      waitUntil: () => {
        throw new Error('after() called outside a request');
      },
      onEvent: (event) => {
        if (event.background) filled();
      },
    });

    const first = await generator.generate(payload());
    await backgroundDone;
    const next = await generator.generate(payload());

    expect(first.degradedReason).toBe('not-cached');
    expect(next.source).toBe('cache');
  });

  it('refuses per-shopper mode, where almost no call would reach a page', () => {
    expect(() =>
      createComponentGenerator({ waitForModel: false, generation: 'per-shopper' }),
    ).toThrow(RangeError);
  });

  it('refuses a store that keeps nothing, where no call could reach a page', () => {
    expect(() =>
      createComponentGenerator({ waitForModel: false, cache: createNullSpecCache() }),
    ).toThrow(RangeError);
  });
});

describe('checking its options', () => {
  it.each([
    ['modelTimeoutMs', Number.NaN],
    ['modelTimeoutMs', -1],
    ['modelTimeoutMs', Number.POSITIVE_INFINITY],
    ['modelTimeoutMs', 2_147_483_648],
    ['cacheTimeoutMs', Number.NaN],
    ['cacheTimeoutMs', -1],
    ['cacheTimeoutMs', Number.POSITIVE_INFINITY],
    ['cacheTimeoutMs', 2_147_483_648],
  ])('refuses %s of %s, which a timer would fire after about 1ms', (name, value) => {
    expect(() => createComponentGenerator({ [name]: value })).toThrow(
      new RegExp(`^${name} must be`),
    );
    expect(() => createComponentGenerator({ [name]: value })).toThrow(RangeError);
  });

  it('says an unset environment variable is the likely cause of a NaN timeout', () => {
    expect(() => createComponentGenerator({ modelTimeoutMs: Number.NaN })).toThrow(
      /environment variable/,
    );
  });

  it('shows a numeric string in quotes so the cause is visible', () => {
    expect(() => createComponentGenerator({ modelTimeoutMs: '1500' as unknown as number })).toThrow(
      /received "1500"/,
    );
  });

  it('accepts timeouts from 0 to 2147483647', () => {
    expect(() =>
      createComponentGenerator({ modelTimeoutMs: 0, cacheTimeoutMs: 2_147_483_647 }),
    ).not.toThrow();
  });

  it('refuses a generation it does not know, rather than running per shopper', () => {
    expect(() => createComponentGenerator({ generation: 'Cohort' as 'cohort' })).toThrow(
      new RangeError(`generation must be 'cohort' or 'per-shopper', received "Cohort"`),
    );
  });

  it('refuses a misspelled generation before the waitForModel check can let it through', () => {
    expect(() =>
      createComponentGenerator({ waitForModel: false, generation: 'Cohort' as 'cohort' }),
    ).toThrow(/^generation must be/);
  });

  it('refuses a rank it does not know', () => {
    expect(() => createComponentGenerator({ rank: 'Signals' as 'signals' })).toThrow(
      new RangeError(`rank must be 'signals' or 'given', received "Signals"`),
    );
  });

  it('takes the defaults for options that are present but undefined', () => {
    expect(() =>
      createComponentGenerator({
        generation: undefined,
        rank: undefined,
        modelTimeoutMs: undefined,
        cacheTimeoutMs: undefined,
      } as unknown as ComponentGeneratorOptions),
    ).not.toThrow();
  });
});

describe('generateDeterministic', () => {
  it('never consults the model, even when one is configured', async () => {
    const counted = countingProvider();

    const spec = createComponentGenerator({ provider: counted.provider }).generateDeterministic(
      payload(),
    );

    expect(counted.calls).toBe(0);
    expect(spec.source).toBe('fallback');
    expect(spec.degradedReason).toBe('requested');
  });

  it('is synchronous, so it can be used where awaiting is not an option', () => {
    const spec = createComponentGenerator().generateDeterministic(payload());

    expect(spec.headline.length).toBeGreaterThan(0);
  });
});

const cohortMate = (id: string, likedSku: string): TrackingInputDraft =>
  payload({
    user: { id, segment: 'loyalty' },
    signals: { likes: [{ sku: likedSku, at: 1_700_000_000_000 }] },
  });

const SHARED_CANDIDATES = ['TR-101', 'TR-102', 'TR-201', 'TR-202'];
const SEEN_BY_FIRST = ['TR-101', 'TR-102'];
const SEEN_BY_SECOND = ['TR-201', 'TR-202'];

const cohortShopper = (id: string, seen: string[]): TrackingInputDraft =>
  payload({
    user: { id, segment: 'loyalty' },
    signals: {
      likes: [{ sku: seen[0]!, at: 1_700_000_000_000 }],
      cart: SHARED_CANDIDATES.filter((sku) => !seen.includes(sku)).map((sku) => ({ sku })),
    },
    candidates: SHARED_CANDIDATES.map((sku) => product(sku)),
  });

describe('generation modes', () => {
  it('keeps the host order in cohort mode when told to', async () => {
    const rendered = await generatorWith({
      provider: countingProvider(specOf([gridBlock(['A', 'B', 'C', 'D'])])).provider,
      rank: 'given',
    }).generate({
      user: { id: 'S-0001', segment: 'loyalty' },
      context: { surface: 'pdp' },
      candidates: ['A', 'B', 'C', 'D', 'E', 'F'].map((sku) =>
        product(sku, { rating: sku === 'F' ? 5 : 1 }),
      ),
    });

    expect(placedSkus(rendered)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('asks the model once for a whole cohort', async () => {
    const counting = countingProvider();
    const generator = createComponentGenerator({
      provider: counting.provider,
      cache: createMemorySpecCache(),
    });

    await generator.generate(cohortMate('S-0001', 'TR-101'));
    await generator.generate(cohortMate('S-0002', 'TR-102'));

    expect(counting.calls).toBe(1);
  });

  it('asks once per shopper when told to', async () => {
    const counting = countingProvider();
    const generator = createComponentGenerator({
      provider: counting.provider,
      cache: createMemorySpecCache(),
      generation: 'per-shopper',
    });

    await generator.generate(cohortMate('S-0001', 'TR-101'));
    await generator.generate(cohortMate('S-0002', 'TR-102'));

    expect(counting.calls).toBe(2);
  });

  it('serves the second shopper from cache, with products of their own', async () => {
    const generator = createComponentGenerator({
      provider: countingProvider().provider,
      cache: createMemorySpecCache(),
    });

    const first = await generator.generate(cohortShopper('S-0001', SEEN_BY_FIRST));
    const second = await generator.generate(cohortShopper('S-0002', SEEN_BY_SECOND));

    expect(first.source).toBe('llm');
    expect(second.source).toBe('cache');
    expect(placedSkus(first).length).toBeGreaterThan(0);
    expect(placedSkus(second).length).toBeGreaterThan(0);
    expect(placedSkus(first).every((sku) => SEEN_BY_FIRST.includes(sku))).toBe(true);
    expect(placedSkus(second).every((sku) => SEEN_BY_SECOND.includes(sku))).toBe(true);
  });

  it('renders even when the model names products that do not exist', async () => {
    const generator = createComponentGenerator({
      provider: respondingWith(modelSpec(['GHOST-1', 'GHOST-2'])),
      cache: createNullSpecCache(),
    });

    const spec = await generator.generate(payload());

    expect(spec.source).toBe('llm');
    expect(placedSkus(spec)).toEqual(['TR-101', 'TR-102']);
  });

  describe('a line about what the shopper did', () => {
    const saying = (subheadline: string) =>
      respondingWith({ ...modelSpec(['TR-101']), subheadline });

    const seen = { sku: 'TR-102' };

    const NEVER_TOLD: [string, TrackingInputDraft['signals']][] = [
      ['Because you viewed trail shoes', { mostViewed: [{ ...seen, views: 4 }] }],
      ['Back because you loved the last one', { likes: [seen] }],
      ['From your recent searches', { recentSearches: ['tent'] }],
    ];

    it.each(NEVER_TOLD)(
      'is dropped in cohort mode, kept per shopper: %s',
      async (line, signals) => {
        const provider = saying(line);
        const shopper = payload({ signals });

        const cohort = await generatorWith({ provider }).generate(shopper);
        expect(cohort.source).toBe('llm');
        expect(cohort.subheadline).toBeNull();

        const perShopper = generatorWith({ provider, generation: 'per-shopper' });
        expect((await perShopper.generate(shopper)).subheadline).toBe(line);
      },
    );

    it('is dropped in cohort mode on a product page, where the prompt leaves the product out', async () => {
      const line = 'More like the pack you viewed';
      const onProduct = payload({ context: { surface: 'pdp', currentSku: 'TR-102' } });

      const spec = await generatorWith({ provider: saying(line) }).generate(onProduct);
      expect(spec.subheadline).toBeNull();
    });

    const ON_THE_PAGE: [string, Partial<TrackingInputDraft>][] = [
      ["Goes with what's in your cart", { signals: { cart: [seen] } }],
      ['Pick up where you left off', { signals: { cart: [seen] } }],
      ['Goes with what you just ordered', { signals: { lastPurchased: [seen] } }],
      ['Inspired by your search', { context: { surface: 'search', searchQuery: 'tent' } }],
    ];

    it.each(ON_THE_PAGE)(
      'is checked against this shopper in cohort mode: %s',
      async (line, own) => {
        const generator = generatorWith({ provider: saying(line) });

        expect((await generator.generate(payload(own))).subheadline).toBe(line);
        expect((await generator.generate(payload())).subheadline).toBeNull();
      },
    );

    it('does not count a blank recent search as a search', async () => {
      const provider = saying('You searched for a tent');
      const generator = generatorWith({ provider, generation: 'per-shopper' });
      const shopper = payload({ signals: { recentSearches: ['  '] } });

      expect((await generator.generate(shopper)).subheadline).toBeNull();
    });

    it.each(['', '  '])('does not count an empty search box as a search: "%s"', async (query) => {
      const generator = generatorWith({ provider: saying('You searched for a tent') });
      const context = { surface: 'search', searchQuery: query };

      expect((await generator.generate(payload({ context }))).subheadline).toBeNull();
    });
  });

  it('shows two shoppers in one cohort a bundle each, chosen for them', async () => {
    const bundleSpec: GeneratedSpec = {
      tone: 'neutral',
      headline: 'Buy them together',
      subheadline: null,
      blocks: [{ kind: 'bundle', title: 'Get set up', body: null, ctaLabel: null, bundleId: null }],
      rationale: 'Test fixture.',
    };

    const withBundles = (id: string, cartSku: string): TrackingInputDraft => ({
      user: { id, segment: 'loyalty' },
      context: { surface: 'pdp' },
      candidates: [product('A'), product('B'), product('C'), product('D')],
      bundles: [
        { id: 'BUN-AB', skus: ['A', 'B'], price: 10 },
        { id: 'BUN-CD', skus: ['C', 'D'], price: 20 },
      ],
      signals: { cart: [{ sku: cartSku, at: 1_700_000_000_000 }] },
    });

    const generator = createComponentGenerator({
      provider: countingProvider(bundleSpec).provider,
      cache: createMemorySpecCache(),
    });

    const first = await generator.generate(withBundles('S-0001', 'A'));
    const second = await generator.generate(withBundles('S-0002', 'C'));

    expect(second.source).toBe('cache');
    expect(bundleIdOf(first)).toBe('BUN-AB');
    expect(bundleIdOf(second)).toBe('BUN-CD');
  });
});

describe('keeping room for the set', () => {
  const CATALOG = ['A', 'B', 'C', 'D', 'E', 'F'];
  const SETS = [
    { id: 'BUN-AB', skus: ['A', 'B'], price: 10 },
    { id: 'BUN-CD', skus: ['C', 'D'], price: 20 },
  ];

  const shopper = (overrides: Partial<TrackingInputDraft> = {}): TrackingInputDraft => ({
    user: { id: 'S-0001', segment: 'loyalty' },
    context: { surface: 'pdp' },
    candidates: CATALOG.map((sku) => product(sku)),
    bundles: SETS,
    signals: { cart: [{ sku: 'C', at: 1_700_000_000_000 }] },
    ...overrides,
  });

  const generatorFor = (spec: GeneratedSpec, options: ComponentGeneratorOptions = {}) =>
    generatorWith({ provider: countingProvider(spec).provider, ...options });

  const shownProducts = (spec: { blocks: GeneratedSpec['blocks'] }): string[] => {
    const shown: string[] = [];
    for (const block of spec.blocks) {
      if (block.kind === 'grid' || block.kind === 'carousel') {
        for (const item of block.items) shown.push(item.sku);
      }
      if (block.kind === 'hero' && block.sku !== null) shown.push(block.sku);
      if (block.kind === 'bundle' && block.bundleId !== null) {
        const chosen = SETS.find((candidate) => candidate.id === block.bundleId);
        if (chosen) for (const sku of chosen.skus) shown.push(sku);
      }
    }
    return shown;
  };

  it('renders the grid and the set together', async () => {
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
    ).generate(shopper());

    expect(placedSkus(rendered)).toEqual(['A', 'B']);
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
  });

  it('fits a hero, a grid and a set inside the item budget', async () => {
    const rendered = await generatorFor(
      specOf([heroBlock('E'), gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
    ).generate(shopper());

    expect(heroSkuOf(rendered)).toBe('E');
    expect(placedSkus(rendered)).toEqual(['A']);
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(shownProducts(rendered)).toHaveLength(4);
  });

  it('renders the set the hero has left free, not the one it took a product from', async () => {
    const rendered = await generatorFor(
      specOf([heroBlock('D'), gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
    ).generate(shopper());

    expect(heroSkuOf(rendered)).toBe('D');
    expect(bundleIdOf(rendered)).toBe('BUN-AB');
    expect(placedSkus(rendered)).toEqual(['E']);
    expect(shownProducts(rendered)).toHaveLength(4);
  });

  it('counts a hero below the set that names a product in it once', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), bundleBlock, heroBlock('D')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(placedSkus(rendered)).toEqual(['A']);
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(heroSkuOf(rendered)).toBeNull();
    expect(events[0]?.violations).toEqual(['duplicate-sku:D']);
  });

  it('keeps the hero below the set its product when the set would fill the budget', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), bundleBlock, heroBlock('D')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 2 } }));

    expect(placedSkus(rendered)).toEqual(['A']);
    expect(heroSkuOf(rendered)).toBe('D');
    expect(bundleIdOf(rendered)).toBeNull();
    expect(events[0]?.violations).toEqual(['no-bundle']);
  });

  it('keeps the hero below the set its product when a one-card grid sits above', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(specOf([gridBlock(['A']), bundleBlock, heroBlock('E')]), {
      onEvent: (event) => events.push(event),
    }).generate(shopper({ context: { surface: 'pdp', maxItems: 2 } }));

    expect(placedSkus(rendered)).toEqual(['A']);
    expect(heroSkuOf(rendered)).toBe('E');
    expect(bundleIdOf(rendered)).toBeNull();
    expect(events[0]?.violations).toEqual(['no-bundle']);
  });

  it('keeps the hero below the set its product when the one card above names a product this shopper cannot see', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([gridBlock(['GONE-1']), bundleBlock, heroBlock('E')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 2 } }));

    expect(placedSkus(rendered)).toEqual(['A']);
    expect(heroSkuOf(rendered)).toBe('E');
    expect(bundleIdOf(rendered)).toBeNull();
    expect(events[0]?.violations).toEqual(['no-bundle']);
  });

  it('counts a hero product named twice once', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([heroBlock('E'), heroBlock('E'), gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper());

    expect(heroSkuOf(rendered)).toBe('E');
    expect(placedSkus(rendered)).toEqual(['A']);
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(events[0]?.violations).toEqual(['duplicate-sku:E']);
  });

  it('renders the set it chose whichever side of it the hero sits', async () => {
    const rendered = await generatorFor(
      specOf([bundleBlock, heroBlock('D'), gridBlock(['A', 'B', 'C', 'D'])]),
    ).generate(shopper());

    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(heroSkuOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['A', 'B']);
    expect(shownProducts(rendered)).toHaveLength(4);
  });

  it('gives the grid back the slot of a hero product this shopper cannot see', async () => {
    const rendered = await generatorFor(
      specOf([heroBlock('F'), gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
    ).generate(
      shopper({
        candidates: CATALOG.map((sku) => product(sku, { isInStock: sku !== 'F' })),
      }),
    );

    expect(heroSkuOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['A', 'B']);
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
  });

  it('leaves the set room a hero product this shopper cannot see would have taken', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([heroBlock('F'), gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
      { onEvent: (event) => events.push(event) },
    ).generate(
      shopper({
        context: { surface: 'pdp', maxItems: 3 },
        candidates: CATALOG.map((sku) => product(sku, { isInStock: sku !== 'F' })),
      }),
    );

    expect(heroSkuOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['A']);
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(events[0]?.violations).toEqual(['unknown-sku:F']);
  });

  it('gives the grid back the slot of a hero naming a product in the cart', async () => {
    const rendered = await generatorFor(
      specOf([heroBlock('C'), gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
    ).generate(shopper());

    expect(heroSkuOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['A', 'B']);
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
  });

  it('gives the grid back the slot of a hero below the set naming the product being looked at', async () => {
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), bundleBlock, heroBlock('E')]),
    ).generate(shopper({ context: { surface: 'pdp', currentSku: 'E' } }));

    expect(heroSkuOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['A', 'B']);
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
  });

  it('counts a hero below the bundle block toward the room it reserves', async () => {
    const carousel: Block = {
      kind: 'carousel',
      title: null,
      items: [{ sku: 'A', basis: 'popular', reason: null, badge: null, emphasis: 'normal' }],
    };

    const rendered = await generatorFor(
      specOf([carousel, gridBlock(['A', 'B', 'C', 'D']), bundleBlock, heroBlock('E')]),
    ).generate(shopper());

    expect(heroSkuOf(rendered)).toBe('E');
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
  });

  it('keeps every product in the set out of the grid', async () => {
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
    ).generate(shopper({ signals: { cart: [{ sku: 'A', at: 1_700_000_000_000 }] } }));

    expect(bundleIdOf(rendered)).toBe('BUN-AB');
    expect(placedSkus(rendered)).toEqual(['C', 'D']);
    expect(shownProducts(rendered)).toHaveLength(4);
  });

  it('fills the whole grid when the spec has no bundle block', async () => {
    const rendered = await generatorFor(specOf([gridBlock(['A', 'B', 'C', 'D'])])).generate(
      shopper(),
    );

    expect(placedSkus(rendered)).toEqual(['A', 'B', 'D', 'E']);
  });

  it('keeps the hero product out of the grid when the spec has no bundle block', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(specOf([heroBlock('A'), gridBlock(['A', 'B', 'C'])]), {
      onEvent: (event) => events.push(event),
    }).generate(shopper());

    expect(heroSkuOf(rendered)).toBe('A');
    expect(placedSkus(rendered)).toEqual(['B', 'D', 'E']);
    expect(events[0]?.violations).toEqual([]);
  });

  it('keeps the hero its product when the grid comes first and there is no bundle block', async () => {
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), heroBlock('A')]),
    ).generate(shopper());

    expect(heroSkuOf(rendered)).toBe('A');
    expect(placedSkus(rendered)).toEqual(['B', 'D', 'E']);
  });

  it('gives the grid back the slot of a hero naming a product in the cart when the spec has no bundle block', async () => {
    const rendered = await generatorFor(
      specOf([heroBlock('C'), gridBlock(['A', 'B', 'C', 'D'])]),
    ).generate(shopper());

    expect(heroSkuOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['A', 'B', 'D', 'E']);
  });

  it('keeps the hero product out of the grid when the shop offers no sets', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), bundleBlock, heroBlock('A')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ bundles: [] }));

    expect(heroSkuOf(rendered)).toBe('A');
    expect(placedSkus(rendered)).toEqual(['B', 'D', 'E']);
    expect(events[0]?.violations).toEqual(['no-bundle']);
  });

  it('keeps the hero product out of the grids on both sides of a set that does not fit', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), bundleBlock, heroBlock('A'), gridBlock(['A'])]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(heroSkuOf(rendered)).toBe('A');
    expect(placedSkus(rendered)).toEqual(['B', 'D']);
    expect(bundleIdOf(rendered)).toBeNull();
    expect(events[0]?.violations).toEqual(['no-bundle', 'empty-block:grid']);
  });

  it('keeps the hero product out of a carousel when the set does not fit', async () => {
    const events: GenerationEvent[] = [];
    const carousel: Block = {
      kind: 'carousel',
      title: null,
      items: ['A', 'B', 'C', 'D'].map((sku) => ({
        sku,
        basis: 'popular',
        reason: null,
        badge: null,
        emphasis: 'normal',
      })),
    };
    const rendered = await generatorFor(specOf([carousel, bundleBlock, heroBlock('A')]), {
      onEvent: (event) => events.push(event),
    }).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(heroSkuOf(rendered)).toBe('A');
    expect(placedSkus(rendered)).toEqual(['B', 'D']);
    expect(bundleIdOf(rendered)).toBeNull();
    expect(events[0]?.violations).toEqual(['no-bundle']);
  });

  it('keeps room for a set below an empty carousel', async () => {
    const events: GenerationEvent[] = [];
    const empty: Block = { kind: 'carousel', title: null, items: [] };
    const rendered = await generatorFor(
      specOf([empty, bundleBlock, gridBlock(['A']), heroBlock('A')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(heroSkuOf(rendered)).toBe('A');
    expect(placedSkus(rendered)).toEqual([]);
    expect(events[0]?.violations).toEqual(['empty-block:carousel', 'empty-block:grid']);
  });

  it('keeps room for a set below an empty grid', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([gridBlock([]), bundleBlock, gridBlock(['A', 'B', 'C', 'D']), heroBlock('E')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(heroSkuOf(rendered)).toBe('E');
    expect(placedSkus(rendered)).toEqual([]);
    expect(events[0]?.violations).toEqual(['empty-block:grid', 'empty-block:grid']);
  });

  it('keeps room for the first bundle block, not a later one', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([bundleBlock, gridBlock(['A', 'B', 'C', 'D']), bundleBlock, heroBlock('E')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(heroSkuOf(rendered)).toBe('E');
    expect(placedSkus(rendered)).toEqual([]);
    expect(events[0]?.violations).toEqual(['empty-block:grid', 'no-bundle']);
  });

  it('keeps room for the set of the first bundle block when a later one would choose another', async () => {
    const rendered = await generatorFor(
      specOf([bundleBlock, heroBlock('D'), gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
    ).generate(shopper());

    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(heroSkuOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['A', 'B']);
  });

  it('keeps room for a set that is the first block', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([bundleBlock, gridBlock(['A', 'B', 'C', 'D']), heroBlock('E')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper());

    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(placedSkus(rendered)).toEqual(['A']);
    expect(heroSkuOf(rendered)).toBe('E');
    expect(events[0]?.violations).toEqual([]);
  });

  it('keeps room for a set below the heroes and above every grid', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([heroBlock('E'), heroBlock('F'), bundleBlock, gridBlock(['A', 'B', 'C', 'D'])]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper());

    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(placedSkus(rendered)).toEqual([]);
    expect(events[0]?.violations).toEqual(['empty-block:grid']);
  });

  it('keeps room for a set above every grid even when the heroes below it go over the budget', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([bundleBlock, gridBlock(['A', 'B', 'C', 'D']), heroBlock('E'), heroBlock('F')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(placedSkus(rendered)).toEqual([]);
    expect(heroSkuOf(rendered)).toBe('E');
    expect(events[0]?.violations).toEqual(['empty-block:grid', 'budget:dropped:F']);
  });

  it('counts a hero product named twice once when it looks for a set', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([heroBlock('E'), heroBlock('E'), bundleBlock, gridBlock(['A', 'B', 'C', 'D'])]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(placedSkus(rendered)).toEqual([]);
    expect(events[0]?.violations).toEqual(['duplicate-sku:E', 'empty-block:grid']);
  });

  it('counts every hero above the bundle block when it looks for a set', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([heroBlock('E'), heroBlock('D'), bundleBlock, gridBlock(['A', 'B', 'C', 'D'])]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(bundleIdOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['A']);
    expect(events[0]?.violations).toEqual(['no-bundle']);
  });

  it('keeps room for a set above every grid, since it shows whatever the grid does', async () => {
    const events: GenerationEvent[] = [];
    const copy: Block = { kind: 'copy', title: null, body: 'Built for long days out.' };
    const rendered = await generatorFor(
      specOf([copy, bundleBlock, gridBlock(['A', 'B', 'C', 'D']), heroBlock('A')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(heroSkuOf(rendered)).toBe('A');
    expect(placedSkus(rendered)).toEqual([]);
    expect(events[0]?.violations).toEqual(['empty-block:grid']);
  });

  it('lets a set below the grid take the room of the heroes below it when they fill the budget', async () => {
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C']), bundleBlock, heroBlock('E'), heroBlock('F')]),
    ).generate(shopper());

    const heroSkus: (string | null)[] = [];
    for (const block of rendered.blocks) {
      if (block.kind === 'hero') heroSkus.push(block.sku);
    }
    expect(placedSkus(rendered)).toEqual(['A', 'B']);
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(heroSkus).toEqual([null, null]);
  });

  it('fills the whole grid when the shop offers no sets', async () => {
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
    ).generate(shopper({ bundles: [] }));

    expect(placedSkus(rendered)).toEqual(['A', 'B', 'D', 'E']);
    expect(bundleIdOf(rendered)).toBeNull();
  });

  it('keeps no room for the set when an empty list sits above the grid', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([gridBlock([]), gridBlock(['A', 'B', 'C', 'D']), bundleBlock, heroBlock('E')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 2 } }));

    expect(placedSkus(rendered)).toEqual(['A']);
    expect(heroSkuOf(rendered)).toBe('E');
    expect(bundleIdOf(rendered)).toBeNull();
    expect(events[0]?.violations).toEqual(['empty-block:grid', 'no-bundle']);
  });

  it('keeps no room for the set when an empty list sits between the grid and the set', async () => {
    const events: GenerationEvent[] = [];
    const empty: Block = { kind: 'carousel', title: null, items: [] };
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), empty, bundleBlock, heroBlock('E')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 2 } }));

    expect(placedSkus(rendered)).toEqual(['A']);
    expect(heroSkuOf(rendered)).toBe('E');
    expect(bundleIdOf(rendered)).toBeNull();
    expect(events[0]?.violations).toEqual(['empty-block:carousel', 'no-bundle']);
  });

  it('keeps no room for the set when a list sits higher up, even with a hero in between', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), heroBlock('E'), bundleBlock, heroBlock('F')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper({ context: { surface: 'pdp', maxItems: 3 } }));

    expect(placedSkus(rendered)).toEqual(['A']);
    expect(bundleIdOf(rendered)).toBeNull();
    expect(events[0]?.violations).toEqual(['no-bundle']);
  });

  it('keeps no room for the set when it would leave the grid empty', async () => {
    const tight = shopper({ context: { surface: 'pdp', maxItems: 3 } });

    const rendered = await generatorFor(
      specOf([heroBlock('E'), gridBlock(['A', 'B', 'C', 'D']), bundleBlock]),
    ).generate(tight);
    const withoutSet = await generatorFor(
      specOf([heroBlock('E'), gridBlock(['A', 'B', 'C', 'D'])]),
    ).generate(tight);

    expect(bundleIdOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(placedSkus(withoutSet));
    expect(heroSkuOf(rendered)).toBe('E');
  });

  it('keeps no room for blocks past the block cap', async () => {
    const events: GenerationEvent[] = [];
    const copy: Block = { kind: 'copy', title: null, body: 'Built for long days out.' };
    const banner: Block = {
      kind: 'banner',
      tone: 'info',
      text: 'Trail season is here.',
      ctaLabel: null,
    };

    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), copy, banner, copy, bundleBlock, heroBlock('A')]),
      { onEvent: (event) => events.push(event) },
    ).generate(shopper());

    expect(bundleIdOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['A', 'B', 'D', 'E']);
    expect(events[0]?.violations).toEqual(['too-many-blocks:6']);
  });

  it('keeps a second bundle block from going over the item budget', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorFor(
      specOf([gridBlock(['A', 'B', 'C', 'D']), bundleBlock, bundleBlock]),
      {
        onEvent: (event) => events.push(event),
      },
    ).generate(shopper());

    const bundleBlocks = rendered.blocks.filter((block) => block.kind === 'bundle');
    expect(bundleBlocks).toHaveLength(1);
    expect(bundleIdOf(rendered)).toBe('BUN-CD');
    expect(shownProducts(rendered).length).toBeLessThanOrEqual(4);
    expect(events[0]?.violations).toContain('no-bundle');
  });

  it('leaves per-shopper generation alone', async () => {
    const spec = specOf([gridBlock(['A', 'B', 'D', 'E']), bundleBlock]);

    const perShopper = await generatorFor(spec, { generation: 'per-shopper' }).generate(shopper());
    const cohort = await generatorFor(spec).generate(shopper());

    expect(placedSkus(perShopper)).toEqual(['A', 'B', 'D', 'E']);
    expect(bundleIdOf(perShopper)).toBeNull();

    expect(placedSkus(cohort)).toEqual(['A', 'B']);
    expect(bundleIdOf(cohort)).toBe('BUN-CD');
  });
});

describe('what one shopper can put in another shopper page', () => {
  const echoingProvider = (): ComponentProvider => ({
    name: 'echo',
    model: 'echo-model',
    generate: async ({ user }) => ({
      spec: { ...modelSpec(['TR-101']), rationale: user.slice(0, 2000) },
    }),
  });

  it('keeps one shopper searches out of the component the next one gets', async () => {
    const generator = createComponentGenerator({
      provider: echoingProvider(),
      cache: createMemorySpecCache(),
    });

    await generator.generate(
      payload({
        user: { id: 'S-0001', segment: 'loyalty' },
        signals: {
          likes: [{ sku: 'TR-101', at: 1_700_000_000_000 }],
          recentSearches: ['maternity leggings'],
        },
      }),
    );

    const second = await generator.generate(
      payload({
        user: { id: 'S-0002', segment: 'loyalty' },
        signals: {
          likes: [{ sku: 'TR-101', at: 1_700_000_000_000 }],
          recentSearches: ['hiking poles'],
        },
      }),
    );

    expect(second.source).toBe('cache');
    expect(JSON.stringify(second)).not.toContain('maternity leggings');
  });
});

describe('which reasons reach the page unscreened', () => {
  const CLAIM = 'Only 2 left at this price';

  const shopper = payload({ candidates: [product('TR-101', { reason: CLAIM })] });

  const gridWithReason = (sku: string, reason: string): GeneratedSpec =>
    specOf([
      {
        kind: 'grid',
        title: null,
        columns: 2,
        items: [{ sku, basis: 'popular', reason, badge: null, emphasis: 'normal' }],
      },
    ]);

  it("keeps the shop's own sentence in cohort mode, not the model's", async () => {
    const rendered = await generatorWith({
      provider: countingProvider(gridWithReason('MODEL-X', 'whatever the model wrote')).provider,
    }).generate(shopper);

    expect(placedSkus(rendered)).toEqual(['TR-101']);
    expect(reasonOn(rendered)).toBe(CLAIM);
  });

  it('screens the identical sentence in per-shopper mode', async () => {
    const rendered = await generatorWith({
      provider: countingProvider(gridWithReason('TR-101', CLAIM)).provider,
      generation: 'per-shopper',
    }).generate(shopper);

    expect(placedSkus(rendered)).toEqual(['TR-101']);
    expect(reasonOn(rendered)).toBeNull();
  });
});

describe('variants of one product', () => {
  const candidates = [
    product('STR-BLK', { itemGroupId: 'STRIDER-40' }),
    product('STR-WHT', { itemGroupId: 'STRIDER-40' }),
    product('STR-NVY', { itemGroupId: 'STRIDER-40' }),
    product('TMP-BLK'),
    product('GLD-GRY'),
    product('RDG-OLV'),
  ];
  const shopper = (overrides: Partial<TrackingInputDraft> = {}): TrackingInputDraft => ({
    user: { id: 'S-0001' },
    context: { surface: 'pdp' },
    candidates,
    ...overrides,
  });

  it('keeps variants of the hero out of the grid in cohort mode', async () => {
    const rendered = await generatorWith({
      provider: countingProvider(specOf([heroBlock('STR-WHT'), gridBlock(['X', 'Y', 'Z'])]))
        .provider,
    }).generate(shopper());

    expect(heroSkuOf(rendered)).toBe('STR-WHT');
    expect(placedSkus(rendered)).toEqual(['GLD-GRY', 'RDG-OLV', 'TMP-BLK']);
  });

  it('keeps a hero on its variant when the shopper is due another one', async () => {
    const rendered = await generatorWith({
      provider: countingProvider(specOf([heroBlock('STR-WHT'), gridBlock(['X', 'Y', 'Z'])]))
        .provider,
    }).generate(shopper({ signals: { lastPurchased: [{ sku: 'STR-BLK', buyAgain: true }] } }));

    expect(heroSkuOf(rendered)).toBe('STR-WHT');
    expect(placedSkus(rendered)).toEqual(['GLD-GRY', 'RDG-OLV', 'TMP-BLK']);
  });

  it("keeps variants of the set's products out of the grid in cohort mode", async () => {
    const rendered = await generatorWith({
      provider: countingProvider(specOf([gridBlock(['X', 'Y']), bundleBlock])).provider,
      rank: 'given',
    }).generate(shopper({ bundles: [{ id: 'BUN-1', skus: ['STR-NVY', 'TMP-BLK'], price: 25 }] }));

    expect(bundleIdOf(rendered)).toBe('BUN-1');
    expect(placedSkus(rendered)).toEqual(['GLD-GRY', 'RDG-OLV']);
  });

  it('saves no room for a hero below the set that names a variant of a product in it', async () => {
    const rendered = await generatorWith({
      provider: countingProvider(
        specOf([bundleBlock, heroBlock('STR-WHT'), gridBlock(['X', 'Y', 'Z', 'W'])]),
      ).provider,
    }).generate(shopper({ bundles: [{ id: 'BUN-1', skus: ['STR-BLK', 'TMP-BLK'], price: 25 }] }));

    expect(bundleIdOf(rendered)).toBe('BUN-1');
    expect(heroSkuOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['GLD-GRY', 'RDG-OLV']);
  });

  it('keeps the set when a hero below it names a variant of a product in it', async () => {
    const rendered = await generatorWith({
      provider: countingProvider(
        specOf([gridBlock(['X', 'Y', 'Z']), bundleBlock, heroBlock('STR-WHT')]),
      ).provider,
    }).generate(
      shopper({
        context: { surface: 'pdp', maxItems: 3 },
        bundles: [{ id: 'BUN-1', skus: ['STR-BLK', 'TMP-BLK'], price: 25 }],
      }),
    );

    expect(bundleIdOf(rendered)).toBe('BUN-1');
    expect(heroSkuOf(rendered)).toBeNull();
    expect(placedSkus(rendered)).toEqual(['GLD-GRY']);
  });

  it('drops a second variant the model picked in per-shopper mode', async () => {
    const rendered = await generatorWith({
      provider: countingProvider(specOf([gridBlock(['STR-BLK', 'STR-WHT', 'TMP-BLK'])])).provider,
      generation: 'per-shopper',
    }).generate(shopper());

    expect(placedSkus(rendered)).toEqual(['STR-BLK', 'TMP-BLK']);
  });

  it('shows the same blocks as before when no product carries a group', async () => {
    const plain = candidates.map((candidate) => product(candidate.sku));
    const rendered = await generatorWith({
      provider: countingProvider(specOf([gridBlock(['X', 'Y', 'Z', 'W'])])).provider,
    }).generate(shopper({ candidates: plain }));

    expect(placedSkus(rendered)).toEqual(['GLD-GRY', 'RDG-OLV', 'STR-BLK', 'STR-NVY']);
  });
});

describe('a purchase the host marked as due', () => {
  const shopper = (): TrackingInputDraft => ({
    user: { id: 'S-0001' },
    context: { surface: 'pdp' },
    candidates: [product('BEANS-1'), product('FILTER-2'), product('MUG-3')],
    signals: { lastPurchased: [{ sku: 'BEANS-1', buyAgain: true }] },
  });

  it('shows it in a cohort grid, with the line', async () => {
    const events: GenerationEvent[] = [];
    const rendered = await generatorWith({
      provider: countingProvider(specOf([gridBlock(['X', 'Y', 'Z'])])).provider,
      onEvent: (event) => events.push(event),
    }).generate(shopper());
    const items = rendered.blocks.flatMap((block) => (block.kind === 'grid' ? block.items : []));
    const due = items.find((item) => item.sku === 'BEANS-1');

    expect(due?.basis).toBe('popular');
    expect(due?.reason).toBe('You bought this before');
    expect(events.flatMap((event) => event.violations ?? [])).toEqual([]);
  });

  it('shows it once, in the hero, when a hero below the grid names it', async () => {
    const rendered = await generatorWith({
      provider: countingProvider(specOf([gridBlock(['X', 'Y', 'Z']), heroBlock('BEANS-1')]))
        .provider,
    }).generate(shopper());

    expect(heroSkuOf(rendered)).toBe('BEANS-1');
    expect(placedSkus(rendered)).not.toContain('BEANS-1');
  });
});

describe('usage on a thrown provider error', () => {
  const billedError = Object.assign(new Error('stopped at the token budget'), {
    usage: { inputTokens: 84, outputTokens: 2048, cacheReadTokens: 16 },
  });

  it('reaches the event when a page waited for the model', async () => {
    const events: GenerationEvent[] = [];
    await generatorWith({
      provider: throwingProvider(billedError),
      onEvent: (event) => events.push(event),
    }).generate(payload());

    expect(events[0]).toMatchObject({
      degradedReason: 'provider-error',
      calledModel: true,
      error: billedError,
      usage: { inputTokens: 84, outputTokens: 2048, cacheReadTokens: 16 },
    });
  });

  it('reaches the background event under waitForModel: false', async () => {
    const events: GenerationEvent[] = [];
    const running: Promise<unknown>[] = [];
    await createComponentGenerator({
      provider: throwingProvider(billedError),
      cache: createMemorySpecCache(),
      waitForModel: false,
      waitUntil: (work) => running.push(work),
      onEvent: (event) => events.push(event),
    }).generate(payload());
    await Promise.all(running);

    expect(events[1]).toMatchObject({
      degradedReason: 'provider-error',
      background: true,
      error: billedError,
      usage: { inputTokens: 84, outputTokens: 2048, cacheReadTokens: 16 },
    });
  });

  it.each([
    [
      'the usage getter',
      Object.defineProperty(new Error('turned down'), 'usage', {
        get: () => {
          throw new Error('unreadable');
        },
      }),
    ],
    [
      'a token count getter',
      Object.assign(new Error('turned down'), {
        usage: Object.defineProperty({}, 'inputTokens', {
          get: () => {
            throw new Error('unreadable');
          },
        }),
      }),
    ],
  ])('still falls back and reports when %s throws', async (_label, error) => {
    const events: GenerationEvent[] = [];
    const running: Promise<unknown>[] = [];
    const onEvent = (event: GenerationEvent) => events.push(event);

    const spec = await generatorWith({ provider: throwingProvider(error), onEvent }).generate(
      payload(),
    );
    await createComponentGenerator({
      provider: throwingProvider(error),
      cache: createMemorySpecCache(),
      waitForModel: false,
      waitUntil: (work) => running.push(work),
      onEvent,
    }).generate(payload());
    await Promise.all(running);

    expect(spec.degradedReason).toBe('provider-error');
    expect(events.map((event) => [event.degradedReason, event.usage])).toEqual([
      ['provider-error', undefined],
      ['not-cached', undefined],
      ['provider-error', undefined],
    ]);
  });

  it.each([
    [
      'keeps only finite token counts',
      { inputTokens: 84, outputTokens: NaN, cacheReadTokens: '16', input_tokens: 9 },
      { inputTokens: 84 },
    ],
    ['is left out when it holds no token counts', { total: 'SHOPPER-SEARCH-TERM' }, undefined],
    ['is left out when it is null', null, undefined],
  ])('%s', async (_label, usage, expected) => {
    const events: GenerationEvent[] = [];
    await generatorWith({
      provider: throwingProvider(Object.assign(new Error('turned down'), { usage })),
      onEvent: (event) => events.push(event),
    }).generate(payload());

    expect(events[0]?.degradedReason).toBe('provider-error');
    expect(events[0]?.usage).toEqual(expected);
  });
});

describe('preventing unusable generations from poisoning the cache without retry storms', () => {
  it.each([
    [
      'an unbacked claim in the headline',
      { ...modelSpec(['TR-101']), headline: 'Our 3 favourites for wet weather' },
    ],
    [
      'only prose blocks that carry no products',
      { ...specOf([{ kind: 'copy', title: null, body: 'Trail season is here.' }]) },
    ],
    ['a hero naming a product that is not in the catalog', specOf([heroBlock('GHOST-1')])],
  ])(
    'cools down after %s across 10 page views (1 call) and retries after the cooldown',
    async (_label, badSpec) => {
      let clock = 1_000;
      let calls = 0;
      const events: GenerationEvent[] = [];
      const provider: ComponentProvider = {
        name: 'recovering',
        model: 'recovering-model',
        generate: async () => {
          calls += 1;
          return { spec: calls === 1 ? badSpec : modelSpec(['TR-101']) };
        },
      };
      const generator = createComponentGenerator({
        provider,
        cache: createMemorySpecCache(),
        now: () => clock,
        onEvent: (event) => events.push(event),
      });

      for (let view = 0; view < 10; view += 1) {
        clock += 500;
        // eslint-disable-next-line no-await-in-loop
        const result = await generator.generate(payload({ user: { id: `shopper-${view}` } }));
        expect(result.source).toBe('fallback');
        expect(result.degradedReason).toBe('unusable-on-serve');
      }

      expect(calls).toBe(1);
      expect(events.map((event) => event.calledModel)).toEqual([
        true,
        false,
        false,
        false,
        false,
        false,
        false,
        false,
        false,
        false,
      ]);

      clock += 10_000;
      const recovered = await generator.generate(payload({ user: { id: 'shopper-11' } }));
      expect(recovered.source).toBe('llm');
      expect(calls).toBe(2);

      const cached = await generator.generate(payload({ user: { id: 'shopper-12' } }));
      expect(cached.source).toBe('cache');
      expect(calls).toBe(2);
    },
  );

  it('makes 1 model call across 10 page views when everything is out of stock, and asks again once restocked', async () => {
    let calls = 0;
    const events: GenerationEvent[] = [];
    const provider: ComponentProvider = {
      name: 'sold-out',
      model: 'sold-out-model',
      generate: async () => {
        calls += 1;
        return { spec: modelSpec(['TR-101']) };
      },
    };
    const generator = createComponentGenerator({
      provider,
      cache: createMemorySpecCache(),
      onEvent: (event) => events.push(event),
    });
    const soldOutCatalog = [
      product('TR-101', { isInStock: false }),
      product('TR-102', { isInStock: false }),
    ];

    for (let view = 0; view < 10; view += 1) {
      // eslint-disable-next-line no-await-in-loop
      const result = await generator.generate(
        payload({ user: { id: `shopper-${view}` }, candidates: soldOutCatalog }),
      );
      expect(result.source).toBe('fallback');
      expect(result.degradedReason).toBe('unusable-on-serve');
    }

    expect(calls).toBe(1);
    expect(events.filter((event) => event.calledModel)).toHaveLength(1);

    const restocked = await generator.generate(payload({ user: { id: 'shopper-11' } }));
    expect(restocked.source).toBe('llm');
    expect(calls).toBe(2);
  });

  it('does not cache an unusable background generation under waitForModel: false, while cooling down retries', async () => {
    let clock = 1_000;
    let calls = 0;
    const events: GenerationEvent[] = [];
    const running: Promise<unknown>[] = [];
    const provider: ComponentProvider = {
      name: 'recovering-bg',
      model: 'recovering-bg-model',
      generate: async () => {
        calls += 1;
        return {
          spec:
            calls === 1
              ? { ...modelSpec(['TR-101']), headline: 'Half price this week' }
              : modelSpec(['TR-101']),
          usage: { inputTokens: 12, outputTokens: 6 },
        };
      },
    };
    const generator = createComponentGenerator({
      provider,
      cache: createMemorySpecCache(),
      waitForModel: false,
      now: () => clock,
      waitUntil: (work) => running.push(work),
      onEvent: (event) => events.push(event),
    });

    await generator.generate(payload());
    await Promise.all(running);

    expect(events[1]).toMatchObject({
      source: 'fallback',
      calledModel: true,
      degradedReason: 'unusable-on-serve',
      usage: { inputTokens: 12, outputTokens: 6 },
      background: true,
    });
    expect(events[1]?.violations).toContain('unverifiable-claim:price:headline');

    for (let view = 2; view <= 10; view += 1) {
      clock += 500;
      // eslint-disable-next-line no-await-in-loop
      const cooledView = await generator.generate(payload({ user: { id: `shopper-${view}` } }));
      expect(cooledView.source).toBe('fallback');
      expect(cooledView.degradedReason).toBe('not-cached');
    }
    await Promise.all(running);
    expect(calls).toBe(1);

    clock += 10_000;
    const retryTrigger = await generator.generate(payload({ user: { id: 'shopper-11' } }));
    expect(retryTrigger.source).toBe('fallback');
    expect(retryTrigger.degradedReason).toBe('not-cached');
    await Promise.all(running);
    expect(calls).toBe(2);

    const served = await generator.generate(payload({ user: { id: 'shopper-12' } }));
    expect(served.source).toBe('cache');
  });

  it('cools down a per-shopper spec whose products are all unusable and retries after the cooldown', async () => {
    let clock = 1_000;
    let calls = 0;
    const provider: ComponentProvider = {
      name: 'per-shopper-recovering',
      model: 'per-shopper-recovering-model',
      generate: async () => {
        calls += 1;
        return { spec: calls === 1 ? modelSpec(['GHOST-1']) : modelSpec(['TR-101']) };
      },
    };
    const generator = createComponentGenerator({
      provider,
      cache: createMemorySpecCache(),
      generation: 'per-shopper',
      now: () => clock,
    });

    const first = await generator.generate(payload());
    const duringCooldown = await generator.generate(payload());
    expect(first.source).toBe('fallback');
    expect(first.degradedReason).toBe('unusable-on-serve');
    expect(duringCooldown.source).toBe('fallback');
    expect(duringCooldown.degradedReason).toBe('unusable-on-serve');
    expect(calls).toBe(1);

    clock += 10_000;
    const second = await generator.generate(payload());
    expect(second.source).toBe('llm');
    expect(calls).toBe(2);
  });
});

describe('locale, clock, phrase customisation, and numeral guidance', () => {
  it('sets spec.locale only when context.locale was explicitly supplied by the caller', async () => {
    const generator = createComponentGenerator({
      provider: countingProvider().provider,
      cache: createMemorySpecCache(),
    });

    const defaultGenerated = await generator.generate(payload());
    const defaultDeterministic = generator.generateDeterministic(payload());
    expect(defaultGenerated).not.toHaveProperty('locale');
    expect(defaultDeterministic).not.toHaveProperty('locale');

    const generated = await generator.generate(
      payload({ context: { surface: 'pdp', locale: 'de-DE' } }),
    );
    const cached = await generator.generate(
      payload({ context: { surface: 'pdp', locale: 'de-DE' } }),
    );
    const fallbackSpec = generator.generateDeterministic(
      payload({ context: { surface: 'pdp', locale: 'ja-JP' } }),
    );

    expect(generated.locale).toBe('de-DE');
    expect(cached.locale).toBe('de-DE');
    expect(fallbackSpec.locale).toBe('ja-JP');
  });

  it('uses the injected now clock for generatedAt, latencyMs, and event elapsedMs', async () => {
    let clock = 5_000;
    const events: GenerationEvent[] = [];
    const provider: ComponentProvider = {
      name: 'clocked',
      model: 'clocked-model',
      generate: async () => {
        clock += 42;
        return { spec: modelSpec(['TR-101']) };
      },
    };
    const generator = createComponentGenerator({
      provider,
      cache: createNullSpecCache(),
      now: () => clock,
      onEvent: (event) => events.push(event),
    });

    const spec = await generator.generate(payload());

    expect(spec.generatedAt).toBe(5_042);
    expect(spec.latencyMs).toBe(42);
    expect(events[0]?.elapsedMs).toBe(42);
  });

  it('forwards hasNumeralInstruction and bannedPhrases into the system prompt and separates cache keys', async () => {
    const seenSystems: string[] = [];
    const provider: ComponentProvider = {
      name: 'prompt-spy',
      model: 'prompt-spy-model',
      generate: async ({ system }) => {
        seenSystems.push(system);
        return { spec: modelSpec(['TR-101']) };
      },
    };
    const sharedCache = createMemorySpecCache();
    const standard = createComponentGenerator({ provider, cache: sharedCache });
    const strictNumerals = createComponentGenerator({
      provider,
      cache: sharedCache,
      hasNumeralInstruction: true,
    });
    const withBanned = createComponentGenerator({
      provider,
      cache: sharedCache,
      bannedPhrases: ['alpine drop'],
    });

    await standard.generate(payload());
    await strictNumerals.generate(payload());
    await withBanned.generate(payload());

    expect(seenSystems).toHaveLength(3);
    expect(seenSystems[0]).not.toContain('Never write digits or numeric symbols');
    expect(seenSystems[0]).not.toContain('Never use any of these words or phrases');
    expect(seenSystems[1]).toContain('Never write digits or numeric symbols');
    expect(seenSystems[2]).toContain(
      'Never use any of these words or phrases in any text field: "alpine drop".',
    );
  });

  it('applies custom bannedPhrases and allowedPhrases during generation and keeps "Loved by hikers and walkers"', async () => {
    const provider = respondingWith({
      ...modelSpec(['TR-101']),
      subheadline: 'Exclusive alpine drop with extra clearance for thick socks',
    });

    const bannedResult = await generatorWith({
      provider,
      bannedPhrases: ['alpine drop'],
      allowedPhrases: ['extra clearance for thick socks'],
    }).generate(payload());
    expect(bannedResult.subheadline).toBeNull();

    const allowedProvider = respondingWith({
      ...modelSpec(['TR-101']),
      subheadline: 'Extra clearance for thick socks',
    });
    const allowedResult = await generatorWith({
      provider: allowedProvider,
      allowedPhrases: ['extra clearance for thick socks'],
    }).generate(payload());
    expect(allowedResult.subheadline).toBe('Extra clearance for thick socks');

    const hikersProvider = respondingWith({
      ...modelSpec(['TR-101']),
      headline: 'Picked for you',
      subheadline: 'Loved by hikers and walkers',
    });
    const hikersResult = await generatorWith({ provider: hikersProvider }).generate(payload());
    expect(hikersResult.headline).toBe('Picked for you');
    expect(hikersResult.subheadline).toBe('Loved by hikers and walkers');
  });

  it('validates custom phrase, numeral, and clock options eagerly', () => {
    expect(() =>
      createComponentGenerator({ hasNumeralInstruction: 'yes' as unknown as boolean }),
    ).toThrow(TypeError);
    expect(() => createComponentGenerator({ now: 123 as unknown as () => number })).toThrow(
      TypeError,
    );
    expect(() =>
      createComponentGenerator({ bannedPhrases: ['valid', 123 as unknown as string] }),
    ).toThrow(TypeError);
    expect(() =>
      createComponentGenerator({ allowedPhrases: 'not-an-array' as unknown as string[] }),
    ).toThrow(TypeError);
  });
});
