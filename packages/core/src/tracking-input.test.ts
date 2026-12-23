import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  bundleSchema,
  FIELD_LIMITS,
  parseTrackingInput,
  safeParseTrackingInput,
  type TrackingInputDraft,
} from './tracking-input.js';

const aProduct = {
  sku: 'TR-102',
  title: 'Switchback Trail Shoe GTX',
  category: 'Trail Running',
  price: 174,
};

function minimalPayload(overrides: Partial<TrackingInputDraft> = {}): TrackingInputDraft {
  return {
    user: { id: 'shopper-1' },
    context: { surface: 'pdp' },
    candidates: [aProduct],
    ...overrides,
  };
}

describe('parseTrackingInput', () => {
  it('accepts the minimal payload', () => {
    const input = parseTrackingInput(minimalPayload());

    expect(input.user.id).toBe('shopper-1');
    expect(input.context.surface).toBe('pdp');
    expect(input.candidates).toHaveLength(1);
  });

  it('treats a payload with no signals block as cold start, not an error', () => {
    const input = parseTrackingInput(minimalPayload());

    expect(input.signals.likes).toEqual([]);
    expect(input.signals.dislikes).toEqual([]);
    expect(input.signals.mostViewed).toEqual([]);
    expect(input.signals.lastPurchased).toEqual([]);
    expect(input.signals.cart).toEqual([]);
    expect(input.signals.recentSearches).toEqual([]);
    expect(input.signals.interactions).toEqual([]);
  });

  it('applies the documented defaults so a host need not restate them', () => {
    const input = parseTrackingInput(minimalPayload());

    expect(input.schemaVersion).toBe('1');
    expect(input.context.slot).toBe('recommendations');
    expect(input.context.locale).toBe('en-US');
    expect(input.context.maxItems).toBe(4);
    expect(input.candidates[0]?.currency).toBe('USD');
    expect(input.candidates[0]?.isInStock).toBe(true);
    expect(input.candidates[0]?.tags).toEqual([]);
  });

  it('defaults a view signal to a single view', () => {
    const input = parseTrackingInput(
      minimalPayload({ signals: { mostViewed: [{ sku: 'TR-104' }] } }),
    );

    expect(input.signals.mostViewed[0]?.views).toBe(1);
  });

  it('rejects a payload with no candidates, because nothing could be recommended', () => {
    const result = safeParseTrackingInput(minimalPayload({ candidates: [] }));

    expect(result.success).toBe(false);
  });

  it.each([
    ['a missing user id', { user: { id: '' } }],
    ['a missing surface', { context: { surface: '' } }],
  ])('rejects %s', (_label, overrides) => {
    const result = safeParseTrackingInput(minimalPayload(overrides));

    expect(result.success).toBe(false);
  });

  it('throws rather than returning a partial result, so a caller bug is loud', () => {
    expect(() => parseTrackingInput({ user: { id: 'shopper-1' } })).toThrow();
  });

  it('reports which field failed, so a host can act on the error', () => {
    const result = safeParseTrackingInput(minimalPayload({ user: { id: '' } }));

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['user', 'id']);
  });
});

const loneHighSurrogate = String.fromCharCode(0xd800);
const loneLowSurrogate = String.fromCharCode(0xdc00);
const runningShoeEmoji = String.fromCodePoint(0x1f45f);

const repeat = (size: number) => 'x'.repeat(size);
const sized = <T>(size: number, build: (index: number) => T) =>
  Array.from({ length: size }, (_unused, index) => build(index));

const languageTagOfLength = (size: number) => {
  let tag = 'en';
  while (tag.length < size) {
    tag += `-${'a'.repeat(Math.min(8, size - tag.length - 1))}`;
  }
  return tag;
};

const capCases: Array<[string, keyof typeof FIELD_LIMITS, (size: number) => TrackingInputDraft]> = [
  [
    'a product title',
    'shortText',
    (size) => minimalPayload({ candidates: [{ ...aProduct, title: repeat(size) }] }),
  ],
  [
    "the shop's own reason for a product",
    'reason',
    (size) => minimalPayload({ candidates: [{ ...aProduct, reason: repeat(size) }] }),
  ],
  [
    "a product's item group",
    'identifier',
    (size) => minimalPayload({ candidates: [{ ...aProduct, itemGroupId: repeat(size) }] }),
  ],
  [
    'the item group being viewed',
    'identifier',
    (size) => minimalPayload({ context: { surface: 'pdp', currentItemGroupId: repeat(size) } }),
  ],
  [
    'an interaction type',
    'identifier',
    (size) => minimalPayload({ signals: { interactions: [{ type: repeat(size) }] } }),
  ],
  [
    'a search query',
    'searchQuery',
    (size) => minimalPayload({ context: { surface: 'pdp', searchQuery: repeat(size) } }),
  ],
  [
    'a recent search',
    'searchQuery',
    (size) => minimalPayload({ signals: { recentSearches: [repeat(size)] } }),
  ],
  [
    'a product tag',
    'tag',
    (size) => minimalPayload({ candidates: [{ ...aProduct, tags: [repeat(size)] }] }),
  ],
  [
    'the tags on one product',
    'tagsPerProduct',
    (size) =>
      minimalPayload({
        candidates: [{ ...aProduct, tags: sized(size, (index) => `tag-${index}`) }],
      }),
  ],
  [
    'the entries in an interaction meta',
    'metaEntries',
    (size) =>
      minimalPayload({
        signals: {
          interactions: [
            {
              type: 'filter_applied',
              meta: Object.fromEntries(sized(size, (index) => [`key-${index}`, index])),
            },
          ],
        },
      }),
  ],
  [
    'the signals in one category',
    'signalsPerCategory',
    (size) =>
      minimalPayload({ signals: { likes: sized(size, (index) => ({ sku: `SKU-${index}` })) } }),
  ],
  [
    'the candidate set',
    'candidates',
    (size) =>
      minimalPayload({
        candidates: sized(size, (index) => ({ ...aProduct, sku: `SKU-${index}` })),
      }),
  ],
  [
    'the products in one bundle',
    'productsPerBundle',
    (size) =>
      minimalPayload({
        candidates: sized(size, (index) => ({ ...aProduct, sku: `SKU-${index}` })),
        bundles: [{ id: 'BUN-1', skus: sized(size, (index) => `SKU-${index}`), price: 10 }],
      }),
  ],
  [
    'a locale tag',
    'localeTag',
    (size) => minimalPayload({ context: { surface: 'pdp', locale: languageTagOfLength(size) } }),
  ],
  [
    'the items asked for',
    'maxItems',
    (size) => minimalPayload({ context: { surface: 'pdp', maxItems: size } }),
  ],
  [
    'the bundle set',
    'bundles',
    (size) =>
      minimalPayload({
        candidates: [
          { ...aProduct, sku: 'SKU-0' },
          { ...aProduct, sku: 'SKU-1' },
        ],
        bundles: sized(size, (index) => ({
          id: `BUN-${index}`,
          skus: ['SKU-0', 'SKU-1'],
          price: 10,
        })),
      }),
  ],
];

it('exercises every entry in FIELD_LIMITS, so a new cap cannot ship untested', () => {
  const covered = new Set(capCases.map(([, cap]) => cap));

  expect([...covered].toSorted()).toEqual(Object.keys(FIELD_LIMITS).toSorted());
});

describe.each(capCases)('the cap on %s', (_label, cap, build) => {
  it(`accepts exactly ${cap}`, () => {
    expect(safeParseTrackingInput(build(FIELD_LIMITS[cap])).success).toBe(true);
  });

  it(`rejects one past ${cap}`, () => {
    expect(safeParseTrackingInput(build(FIELD_LIMITS[cap] + 1)).success).toBe(false);
  });
});

describe('FIELD_LIMITS', () => {
  it('is frozen, so one caller cannot loosen validation for the whole process', () => {
    expect(Object.isFrozen(FIELD_LIMITS)).toBe(true);
    expect(() => {
      (FIELD_LIMITS as { metaEntries: number }).metaEntries = 1000;
    }).toThrow(TypeError);
  });

  it('types each cap as a number, so raising one does not change the type', () => {
    expectTypeOf(FIELD_LIMITS).toEqualTypeOf<
      Readonly<
        Record<
          | 'identifier'
          | 'shortText'
          | 'searchQuery'
          | 'tag'
          | 'tagsPerProduct'
          | 'metaEntries'
          | 'signalsPerCategory'
          | 'candidates'
          | 'productsPerBundle'
          | 'bundles'
          | 'localeTag'
          | 'maxItems'
          | 'reason',
          number
        >
      >
    >();
  });
});

describe('unknown fields', () => {
  it.each([
    ['at the top level', { ...minimalPayload(), unexpected: 'value' }],
    [
      'on a signal category',
      { ...minimalPayload(), signals: { recentSeraches: ['hydration vest'] } },
    ],
    ['on a nested object', { ...minimalPayload(), user: { id: 'shopper-1', tier: 'gold' } }],
    [
      'on an extended view signal',
      { ...minimalPayload(), signals: { mostViewed: [{ sku: 'TR-104', vieuws: 3 }] } },
    ],
    [
      'on an extended purchase signal',
      { ...minimalPayload(), signals: { lastPurchased: [{ sku: 'TR-104', quantitiy: 2 }] } },
    ],
  ])('rejects an unknown field %s', (_label, payload) => {
    expect(safeParseTrackingInput(payload).success).toBe(false);
  });

  it('still accepts arbitrary keys inside interaction meta, which is a record by design', () => {
    const result = safeParseTrackingInput(
      minimalPayload({
        signals: { interactions: [{ type: 'filter_applied', meta: { anythingAtAll: 'ok' } }] },
      }),
    );

    expect(result.success).toBe(true);
  });

  it('rejects __proto__ as a meta key rather than dropping it', () => {
    const meta = JSON.parse('{"__proto__": "x"}') as Record<string, string>;
    expect(Object.getPrototypeOf(meta)).toBe(Object.prototype);

    const result = safeParseTrackingInput(
      minimalPayload({ signals: { interactions: [{ type: 'filter_applied', meta }] } }),
    );

    expect(result.success).toBe(false);
  });

  it.each(['constructor', 'prototype'])('carries %s through as ordinary meta', (key) => {
    const meta = JSON.parse(`{"${key}": "acme", "a": "y"}`) as Record<string, string>;

    const input = parseTrackingInput(
      minimalPayload({ signals: { interactions: [{ type: 'filter_applied', meta }] } }),
    );

    const parsed = input.signals.interactions[0]?.meta;
    expect(parsed).toBeDefined();
    expect(Object.getOwnPropertyNames(parsed)).toEqual([key, 'a']);
    expect(parsed?.[key]).toBe('acme');
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
  });
});

describe('host-supplied values that are not merely bounded', () => {
  const withProduct = (overrides: Record<string, unknown>) =>
    safeParseTrackingInput(minimalPayload({ candidates: [{ ...aProduct, ...overrides }] }));

  it.each([
    ['an https url', 'https://cdn.example.com/tr-102.png', true],
    ['an http url', 'http://cdn.example.com/tr-102.png', true],
    ['a javascript: url', 'javascript:alert(1)', false],
    ['a data: url', 'data:image/png;base64,iVBORw0KGgo=', false],
    ['an empty string', '', false],
    ['a root-relative path', '/images/tr-102.png', true],
    ['a protocol-relative url', '//cdn.example.com/tr-102.png', false],
    ['a bare word', 'tr-102.png', false],
    ['a backslash authority', '/\\evil.example/x.png', false],
    ['a tab hiding a second slash', '/\t/evil.example/x.png', false],
    ['a newline hiding two', '/\r\n//evil.example/x.png', false],
    ['a tab hiding a backslash', '/\t\\evil.example/x.png', false],
    ['a tab that stays on the origin', '/images/a\tb.png', true],
  ])('imageUrl: %s', (_label, imageUrl, accepted) => {
    expect(withProduct({ imageUrl }).success).toBe(accepted);
  });

  it('refuses a negative price', () => {
    expect(withProduct({ price: -1 }).success).toBe(false);
  });

  it.each([
    ['an ISO 4217 code', 'EUR', true],
    ['a lowercase code', 'usd', false],
    ['a currency name', 'DOLLARS', false],
  ])('currency: %s', (_label, currency, accepted) => {
    expect(withProduct({ currency }).success).toBe(accepted);
  });

  it.each([
    ['a language on its own', 'en', true],
    ['a language and a region', 'en-US', true],
    ['a script subtag', 'zh-Hant-TW', true],
    ['a numeric region', 'es-419', true],
    ['an Accept-Language header', 'en-US,en;q=0.9', false],
    ['a space', 'en US', false],
    ['an underscore', 'en_US', false],
    ['an empty string', '', false],
  ])('locale: %s', (_label, locale, accepted) => {
    const result = safeParseTrackingInput(minimalPayload({ context: { surface: 'pdp', locale } }));

    expect(result.success).toBe(accepted);
  });

  it.each([
    ['a real timestamp', Date.UTC(2026, 0, 1), true],
    ['zero', 0, true],
    ['a negative timestamp', -1, false],
    ['a year-3000 timestamp', Date.UTC(3000, 0, 1), false],
    ['a fractional timestamp', 1.5, false],
  ])('signal timestamp: %s', (_label, at, accepted) => {
    const result = safeParseTrackingInput(
      minimalPayload({ signals: { likes: [{ sku: 'TR-104', at }] } }),
    );

    expect(result.success).toBe(accepted);
  });

  it.each([
    ['a lone high surrogate', `TR-${loneHighSurrogate}`, false],
    ['a lone high surrogate mid-SKU', `TR-${loneHighSurrogate}-42`, false],
    ['a lone low surrogate', `TR-${loneLowSurrogate}`, false],
    ['a pair in the wrong order', `TR-${loneLowSurrogate}${loneHighSurrogate}`, false],
    ['an emoji outside the basic plane', `TR-${runningShoeEmoji}`, true],
  ])('sku: %s', (_label, sku, accepted) => {
    expect(withProduct({ sku }).success).toBe(accepted);
  });

  it('names the product SKU when it is not well-formed', () => {
    const result = withProduct({ sku: `TR-${loneHighSurrogate}` });

    expect(result.error?.issues[0]?.path).toEqual(['candidates', 0, 'sku']);
  });

  it('rejects a duplicate SKU in the candidate set', () => {
    const result = safeParseTrackingInput(
      minimalPayload({ candidates: [aProduct, { ...aProduct, title: 'Same shoe, listed twice' }] }),
    );

    expect(result.success).toBe(false);
  });
});

const withBundles = (bundles: unknown) => ({
  user: { id: 'S-1' },
  context: { surface: 'pdp' },
  candidates: [
    { sku: 'A', title: 'A', category: 'Tents', price: 10 },
    { sku: 'B', title: 'B', category: 'Tents', price: 20 },
  ],
  bundles,
});

describe('bundles', () => {
  it('accepts a set the shop sells together', () => {
    const parsed = parseTrackingInput(withBundles([{ id: 'BUN-1', skus: ['A', 'B'], price: 25 }]));

    expect(parsed.bundles).toEqual([{ id: 'BUN-1', skus: ['A', 'B'], price: 25, currency: 'USD' }]);
  });

  it('carries the shop own currency for the set', () => {
    const parsed = parseTrackingInput(
      withBundles([{ id: 'BUN-1', skus: ['A', 'B'], price: 25, currency: 'EUR' }]),
    );

    expect(parsed.bundles[0]?.currency).toBe('EUR');
  });

  it('defaults a set to dollars, the same as a product', () => {
    const parsed = parseTrackingInput(withBundles([{ id: 'BUN-1', skus: ['A', 'B'], price: 25 }]));

    expect(parsed.bundles[0]?.currency).toBe('USD');
  });

  it.each([
    ['an ISO 4217 code', 'EUR', true],
    ['a lowercase code', 'usd', false],
    ['a currency name', 'DOLLARS', false],
  ])('bundle currency: %s', (_label, currency, accepted) => {
    const result = safeParseTrackingInput(
      withBundles([{ id: 'BUN-1', skus: ['A', 'B'], price: 25, currency }]),
    );

    expect(result.success).toBe(accepted);
  });

  it('defaults to none, so a host that has no bundles sends nothing', () => {
    const parsed = parseTrackingInput({
      user: { id: 'S-1' },
      context: { surface: 'pdp' },
      candidates: [{ sku: 'A', title: 'A', category: 'Tents', price: 10 }],
    });

    expect(parsed.bundles).toEqual([]);
  });

  it('refuses a bundle naming a product that is not a candidate', () => {
    expect(() =>
      parseTrackingInput(withBundles([{ id: 'BUN-1', skus: ['A', 'GHOST'], price: 25 }])),
    ).toThrow();
  });

  it('refuses a SKU that is not well-formed, even when the bundle is parsed on its own', () => {
    const result = bundleSchema.safeParse({
      id: 'BUN-1',
      skus: ['A', loneHighSurrogate],
      price: 25,
    });

    expect(result.error?.issues[0]?.path).toEqual(['skus', 1]);
  });

  it('refuses a bundle of one', () => {
    expect(() =>
      parseTrackingInput(withBundles([{ id: 'BUN-1', skus: ['A'], price: 25 }])),
    ).toThrow();
  });

  it('refuses a negative price', () => {
    expect(() =>
      parseTrackingInput(withBundles([{ id: 'BUN-1', skus: ['A', 'B'], price: -1 }])),
    ).toThrow();
  });

  it('refuses two sets with the same id', () => {
    expect(() =>
      parseTrackingInput(
        withBundles([
          { id: 'BUN-1', skus: ['A', 'B'], price: 25 },
          { id: 'BUN-1', skus: ['B', 'A'], price: 99 },
        ]),
      ),
    ).toThrow();
  });

  it('refuses a set that lists the same product twice', () => {
    expect(() =>
      parseTrackingInput(withBundles([{ id: 'BUN-1', skus: ['A', 'A'], price: 25 }])),
    ).toThrow();
  });
});

describe('the item group on a product', () => {
  it('is optional, and kept as sent when given', () => {
    const plain = parseTrackingInput(minimalPayload());
    const grouped = parseTrackingInput(
      minimalPayload({ candidates: [{ ...aProduct, itemGroupId: 'STRIDER-40' }] }),
    );

    expect(plain.candidates[0]).not.toHaveProperty('itemGroupId');
    expect(grouped.candidates[0]?.itemGroupId).toBe('STRIDER-40');
  });

  it('rejects an empty group', () => {
    expect(
      safeParseTrackingInput(minimalPayload({ candidates: [{ ...aProduct, itemGroupId: '' }] }))
        .success,
    ).toBe(false);
  });

  it('accepts an optional item group on the render context and rejects an empty one', () => {
    const plain = parseTrackingInput(minimalPayload());
    const grouped = parseTrackingInput(
      minimalPayload({ context: { surface: 'pdp', currentItemGroupId: 'STRIDER-40' } }),
    );

    expect(plain.context).not.toHaveProperty('currentItemGroupId');
    expect(grouped.context.currentItemGroupId).toBe('STRIDER-40');
    expect(
      safeParseTrackingInput(
        minimalPayload({ context: { surface: 'pdp', currentItemGroupId: '' } }),
      ).success,
    ).toBe(false);
  });
});

describe('the buy-again flag on a purchase', () => {
  it('is optional, and kept as sent when given', () => {
    const plain = parseTrackingInput(
      minimalPayload({ signals: { lastPurchased: [{ sku: 'TR-104' }] } }),
    );
    const due = parseTrackingInput(
      minimalPayload({ signals: { lastPurchased: [{ sku: 'TR-104', buyAgain: true }] } }),
    );

    expect(plain.signals.lastPurchased[0]).not.toHaveProperty('buyAgain');
    expect(due.signals.lastPurchased[0]?.buyAgain).toBe(true);
  });

  it('refuses a value that is not a boolean', () => {
    const payload = {
      ...minimalPayload(),
      signals: { lastPurchased: [{ sku: 'TR-104', buyAgain: 'yes' }] },
    };

    expect(safeParseTrackingInput(payload).success).toBe(false);
  });

  it.each(['likes', 'dislikes', 'cart', 'mostViewed'])(
    'is refused on a %s entry, because only a purchase can be due',
    (signal) => {
      const payload = {
        ...minimalPayload(),
        signals: { [signal]: [{ sku: 'TR-104', buyAgain: true }] },
      };

      expect(safeParseTrackingInput(payload).success).toBe(false);
    },
  );
});
