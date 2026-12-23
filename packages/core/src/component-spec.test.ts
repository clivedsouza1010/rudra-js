import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  BANNER_TONES,
  EMPHASIS,
  RECOMMENDATION_BASES,
  TONES,
  blockSchema,
  generatedSpecSchema,
  parseComponentSpec,
  productReferenceSchema,
  safeParseGeneratedSpec,
  type Block,
  type GeneratedSpec,
} from './component-spec.js';

const productRef = {
  sku: 'TR-102',
  basis: 'complements_purchase',
  reason: 'Pairs with the boots you bought',
  badge: null,
  emphasis: 'normal',
};

const spec = (blocks: unknown[]): unknown => ({
  tone: 'neutral',
  headline: 'Back to the trail',
  subheadline: null,
  blocks,
  rationale: 'Leaned on the repeated views of the hydration vest.',
});

describe('generatedSpecSchema', () => {
  it('accepts a minimal spec with no blocks at all', () => {
    expect(safeParseGeneratedSpec(spec([])).success).toBe(true);
  });

  it('accepts every block kind', () => {
    const everyKind = [
      { kind: 'hero', headline: 'Trail season', body: null, sku: 'TR-102', ctaLabel: null },
      { kind: 'grid', title: 'For you', columns: 3, items: [productRef] },
      { kind: 'carousel', title: null, items: [productRef] },
      { kind: 'banner', tone: 'info', text: 'Free returns', ctaLabel: null },
      { kind: 'copy', title: null, body: 'Built for wet rock.' },
    ];

    expect(safeParseGeneratedSpec(spec(everyKind)).success).toBe(true);
  });

  it('rejects a block kind outside the vocabulary', () => {
    expect(safeParseGeneratedSpec(spec([{ kind: 'iframe', src: 'https://evil' }])).success).toBe(
      false,
    );
  });

  it('rejects a grid width the renderer has no layout for', () => {
    const grid = (columns: number) => spec([{ kind: 'grid', title: null, columns, items: [] }]);

    expect(safeParseGeneratedSpec(grid(3)).success).toBe(true);
    expect(safeParseGeneratedSpec(grid(5)).success).toBe(false);
    expect(safeParseGeneratedSpec(grid(1)).success).toBe(false);
  });

  it.each([...TONES])('accepts the tone %s', (tone) => {
    expect(safeParseGeneratedSpec({ ...(spec([]) as object), tone }).success).toBe(true);
  });

  it('rejects a tone outside the enum', () => {
    expect(safeParseGeneratedSpec({ ...(spec([]) as object), tone: 'shouty' }).success).toBe(false);
  });

  it('offers exactly these tones', () => {
    expect(TONES).toEqual(['neutral', 'enthusiastic', 'editorial']);
    expect(BANNER_TONES).toEqual(['info', 'promo']);
  });

  it('rejects the removed tone urgent', () => {
    expect(safeParseGeneratedSpec({ ...(spec([]) as object), tone: 'urgent' }).success).toBe(false);
  });

  it.each(['urgency', 'restock'])('rejects the removed banner tone %s', (tone) => {
    const banner = spec([{ kind: 'banner', tone, text: 'Free returns', ctaLabel: null }]);

    expect(safeParseGeneratedSpec(banner).success).toBe(false);
  });

  it.each([...BANNER_TONES])('accepts the banner tone %s', (tone) => {
    const banner = spec([{ kind: 'banner', tone, text: 'Free returns', ctaLabel: null }]);

    expect(safeParseGeneratedSpec(banner).success).toBe(true);
  });

  it.each([...RECOMMENDATION_BASES])('accepts the recommendation basis %s', (basis) => {
    const grid = spec([
      { kind: 'grid', title: null, columns: 2, items: [{ ...productRef, basis }] },
    ]);

    expect(safeParseGeneratedSpec(grid).success).toBe(true);
  });

  it('rejects a recommendation basis outside the closed set', () => {
    const grid = spec([
      {
        kind: 'grid',
        title: null,
        columns: 2,
        items: [{ ...productRef, basis: 'trending_today' }],
      },
    ]);

    expect(safeParseGeneratedSpec(grid).success).toBe(false);
  });

  it.each([
    [
      'omitted',
      (() => {
        const { basis: _drop, ...rest } = productRef;
        return rest;
      })(),
    ],
    ['null', { ...productRef, basis: null }],
  ])('rejects a basis that is %s, so no pick goes unexplained', (_label, ref) => {
    expect(productReferenceSchema.safeParse(ref).success).toBe(false);
  });

  it.each([...EMPHASIS])('accepts the emphasis %s', (emphasis) => {
    const grid = spec([
      { kind: 'grid', title: null, columns: 2, items: [{ ...productRef, emphasis }] },
    ]);

    expect(safeParseGeneratedSpec(grid).success).toBe(true);
  });
});

describe('what the model cannot say', () => {
  it.each([
    ['a price', { price: 99 }],
    ['a product title', { title: 'Switchback Trail Shoe' }],
    ['an image', { imageUrl: 'https://evil.example.com/x.png' }],
    ['a link', { href: 'javascript:alert(1)' }],
  ])('discards %s smuggled onto a product reference', (_label, extra) => {
    const parsed = productReferenceSchema.parse({ ...productRef, ...extra });

    expect(Object.keys(parsed).toSorted()).toEqual(['badge', 'basis', 'emphasis', 'reason', 'sku']);
    for (const key of Object.keys(extra)) {
      expect(parsed).not.toHaveProperty(key);
    }
  });

  it('rejects markup smuggled in as a block', () => {
    expect(safeParseGeneratedSpec(spec(['<script>alert(1)</script>'])).success).toBe(false);
  });

  it('keeps free text as text, so escaping is the renderer’s only job', () => {
    const parsed = generatedSpecSchema.parse(
      spec([{ kind: 'copy', title: null, body: '<b>bold</b>' }]),
    );
    const [block] = parsed.blocks as [Block];

    expect(block).toEqual({ kind: 'copy', title: null, body: '<b>bold</b>' });
  });
});

describe('provider structured-output compatibility', () => {
  const jsonSchema = z.toJSONSchema(generatedSpecSchema, { io: 'input' });
  const serialised = JSON.stringify(jsonSchema);

  it('converts to JSON Schema at all', () => {
    expect(jsonSchema).toBeTypeOf('object');
  });

  it.each(['minLength', 'maxLength', 'minimum', 'maximum', 'pattern', 'format'])(
    'uses no %s, which strict structured outputs reject',
    (keyword) => {
      expect(serialised).not.toContain(`"${keyword}"`);
    },
  );

  it('declares every property of a product reference as required', () => {
    const parsed = JSON.parse(serialised) as Record<string, unknown>;
    const refSchema = z.toJSONSchema(productReferenceSchema, { io: 'input' }) as {
      properties: Record<string, unknown>;
      required?: string[];
    };

    expect(refSchema.required?.toSorted()).toEqual(Object.keys(refSchema.properties).toSorted());
    expect(parsed).toBeTypeOf('object');
  });

  it('expresses absence as null rather than as a missing key', () => {
    const withoutBadge = {
      sku: 'TR-102',
      basis: 'complements_cart',
      reason: 'Goes with your cart',
      emphasis: 'normal',
    };

    expect(productReferenceSchema.safeParse(withoutBadge).success).toBe(false);
    expect(productReferenceSchema.safeParse({ ...withoutBadge, badge: null }).success).toBe(true);
  });

  it('has no recursion, so the block union stays flat', () => {
    expect(serialised).not.toContain('"$ref": "#"');
  });
});

describe('type surface', () => {
  it('narrows a block by its discriminant', () => {
    const parsed: GeneratedSpec = generatedSpecSchema.parse(
      spec([{ kind: 'grid', title: 'For you', columns: 4, items: [productRef] }]),
    );
    const [block] = parsed.blocks;

    if (block?.kind !== 'grid') throw new Error('expected a grid block');
    expect(block.columns).toBe(4);
    expect(block.items[0]?.sku).toBe('TR-102');
  });

  it('parses a block on its own, not only inside a spec', () => {
    expect(blockSchema.safeParse({ kind: 'copy', title: null, body: 'Hello' }).success).toBe(true);
  });
});

describe('a bundle block', () => {
  const bundleBlock = {
    kind: 'bundle',
    title: 'Get set up in one go',
    body: 'A tent and the bag to carry it.',
    ctaLabel: 'Add both',
    bundleId: null,
  };

  it('is part of the vocabulary', () => {
    expect(() => blockSchema.parse(bundleBlock)).not.toThrow();
  });

  it('names no product of its own', () => {
    const parsed = blockSchema.parse({ ...bundleBlock, skus: ['A', 'B'] });

    expect(parsed).not.toHaveProperty('skus');
  });

  it('accepts a bundleId, because reconciliation fills it in', () => {
    expect(blockSchema.parse({ ...bundleBlock, bundleId: 'BUN-1' })).toMatchObject({
      bundleId: 'BUN-1',
    });
  });
});

describe('recommendation basis', () => {
  it('offers a basis that makes no claim about the shopper', () => {
    expect(RECOMMENDATION_BASES).toContain('popular');
  });

  it('names only bases the framework has the data to verify', () => {
    for (const unverifiable of ['new_arrival', 'back_in_stock', 'trending_today', 'low_stock']) {
      expect(RECOMMENDATION_BASES).not.toContain(unverifiable);
    }
  });

  it('keeps the prose separate from the claim it describes', () => {
    const parsed = productReferenceSchema.parse({
      ...productRef,
      basis: 'most_viewed',
      reason: 'You keep coming back to this',
    });

    expect(parsed.basis).toBe('most_viewed');
    expect(parsed.reason).toBe('You keep coming back to this');
  });
});

describe('parseComponentSpec', () => {
  const componentSpec = {
    ...generatedSpecSchema.parse(spec([])),
    specVersion: '1',
    slot: 'pdp',
    source: 'fallback',
    generatedAt: 0,
    latencyMs: 0,
    provider: null,
    model: null,
  };

  it('accepts a whole spec, metadata included', () => {
    expect(parseComponentSpec(componentSpec)).toStrictEqual(componentSpec);
  });

  it('drops a field it does not know', () => {
    expect(parseComponentSpec({ ...componentSpec, cacheKey: 'k' })).toStrictEqual(componentSpec);
  });

  it('rejects a stored spec that uses the removed tone urgent', () => {
    expect(() => parseComponentSpec({ ...componentSpec, tone: 'urgent' })).toThrow();
  });

  it('keeps the reason a degraded spec gives', () => {
    expect(parseComponentSpec({ ...componentSpec, degradedReason: 'timeout' })).toMatchObject({
      degradedReason: 'timeout',
    });
  });

  it('keeps a valid BCP 47 locale and strips non-BCP-47 or empty locale fields without throwing', () => {
    expect(parseComponentSpec({ ...componentSpec, locale: 'de-DE' })).toStrictEqual({
      ...componentSpec,
      locale: 'de-DE',
    });
    expect(parseComponentSpec(componentSpec)).not.toHaveProperty('locale');
    for (const ignored of ['en_US', '', undefined, null, 42, 'en-u']) {
      const parsed = parseComponentSpec({ ...componentSpec, locale: ignored });
      expect(parsed).toStrictEqual(componentSpec);
      expect(parsed).not.toHaveProperty('locale');
    }
  });

  it.each([
    ['comes from another spec version', { specVersion: '2' }],
    ['has no slot', { slot: undefined }],
    ['names a source core never sets', { source: 'agent' }],
    ['gives a degraded reason core never gives', { degradedReason: 'because' }],
    ['sets its degraded reason to undefined', { degradedReason: undefined }],
    ['has a latency that JSON turned from NaN into null', { latencyMs: null }],
    ['has a timestamp that is not a number', { generatedAt: 'now' }],
    ['names its model with a number', { model: 5 }],
  ])('rejects a spec that %s', (_, change) => {
    expect(() => parseComponentSpec({ ...componentSpec, ...change })).toThrow();
  });
});
