import { describe, expect, it } from 'vitest';
import { buildDigest } from './signal-digest.js';
import { selectProducts } from './product-selection.js';
import { parseTrackingInput, type TrackingInputDraft } from './tracking-input.js';

const product = (sku: string, overrides: Record<string, unknown> = {}) => ({
  sku,
  title: `Product ${sku}`,
  category: 'Trail Running',
  price: 100,
  ...overrides,
});

function pickFor(overrides: Partial<TrackingInputDraft> = {}) {
  const input = parseTrackingInput({
    user: { id: 'shopper-1' },
    context: { surface: 'pdp' },
    candidates: [
      product('TR-101'),
      product('TR-102'),
      product('NU-201', { category: 'Nutrition' }),
    ],
    ...overrides,
  });
  return selectProducts(input, buildDigest(input));
}

const tenOtherViews = Array.from({ length: 10 }, (_, index) => ({
  sku: `OTHER-${index}`,
  views: 20,
}));

const skus = (picks: ReturnType<typeof selectProducts>) => picks.map((pick) => pick.product.sku);

describe('what the selector refuses to pick', () => {
  it.each([
    ['out of stock', { candidates: [product('TR-101', { isInStock: false }), product('TR-102')] }],
    ['disliked', { signals: { dislikes: [{ sku: 'TR-101' }] } }],
    ['already purchased', { signals: { lastPurchased: [{ sku: 'TR-101' }] } }],
    ['already in the cart', { signals: { cart: [{ sku: 'TR-101' }] } }],
    ['the product being viewed', { context: { surface: 'pdp', currentSku: 'TR-101' } }],
  ])('never picks a product that is %s', (_label, overrides) => {
    expect(skus(pickFor(overrides))).not.toContain('TR-101');
  });

  it('returns nothing when every candidate is ineligible', () => {
    expect(pickFor({ candidates: [product('TR-101', { isInStock: false })] })).toEqual([]);
  });
});

describe('ordering', () => {
  it('is total, so two runs over one payload agree', () => {
    const first = skus(pickFor());
    const second = skus(pickFor());

    expect(first).toEqual(second);
  });

  it('breaks a tie on SKU rather than input order', () => {
    const forwards = pickFor({ candidates: [product('B-2'), product('A-1')] });
    const backwards = pickFor({ candidates: [product('A-1'), product('B-2')] });

    expect(skus(forwards)).toEqual(['A-1', 'B-2']);
    expect(skus(backwards)).toEqual(['A-1', 'B-2']);
  });

  it('puts a revisited product above one the shopper has never seen', () => {
    const picks = pickFor({ signals: { mostViewed: [{ sku: 'TR-102', views: 4 }] } });

    expect(skus(picks)[0]).toBe('TR-102');
  });

  it('counts a view on a product outside the ten most viewed', () => {
    const picks = pickFor({
      signals: { mostViewed: [...tenOtherViews, { sku: 'TR-102', views: 3 }] },
    });

    expect(skus(picks)[0]).toBe('TR-102');
    expect(picks[0]?.basis).toBe('most_viewed');
    expect(picks[0]?.reason).toBe('You looked at this before');
  });

  it('adds up the views of a product sent more than once', () => {
    const picks = pickFor({
      signals: {
        mostViewed: [
          { sku: 'TR-102', views: 2 },
          { sku: 'TR-101', views: 3 },
          { sku: 'TR-102', views: 2 },
        ],
      },
    });

    expect(skus(picks)[0]).toBe('TR-102');
  });

  it('lets category affinity outrank a better rating', () => {
    const picks = pickFor({
      candidates: [product('TR-101'), product('NU-201', { category: 'Nutrition', rating: 5 })],
      signals: { likes: [{ sku: 'TR-101' }] },
    });

    expect(skus(picks)[0]).toBe('TR-101');
  });

  it('falls back to rating when no signal separates two products', () => {
    const picks = pickFor({
      candidates: [product('AA-1', { rating: 2 }), product('BB-2', { rating: 5 })],
    });

    expect(skus(picks)[0]).toBe('BB-2');
  });

  it('sorts an unrated product between one rated 4 and one rated 3', () => {
    const picks = pickFor({
      candidates: [product('AA-1', { rating: 4 }), product('BB-2'), product('CC-3', { rating: 3 })],
    });

    expect(skus(picks)).toEqual(['AA-1', 'BB-2', 'CC-3']);
  });

  it('lets shared tags outrank a better rating', () => {
    const picks = pickFor({
      candidates: [
        product('OWNED-1', { tags: ['grip', 'trail', 'cushion'] }),
        product('TAGGED-1', { tags: ['grip', 'trail', 'cushion'] }),
        product('RATED-5', { rating: 5 }),
      ],
      signals: { lastPurchased: [{ sku: 'OWNED-1' }] },
    });

    expect(skus(picks)).toEqual(['TAGGED-1', 'RATED-5']);
  });

  it('ranks three shared tags above two', () => {
    const picks = pickFor({
      candidates: [
        product('OWNED-1', { tags: ['grip', 'trail', 'cushion'] }),
        product('SHARES-3', { tags: ['grip', 'trail', 'cushion'] }),
        product('SHARES-2', { tags: ['grip', 'trail'] }),
      ],
      signals: { lastPurchased: [{ sku: 'OWNED-1' }] },
    });

    expect(skus(picks)).toEqual(['SHARES-3', 'SHARES-2']);
  });

  it('lets a better rating outweigh a single shared tag', () => {
    const picks = pickFor({
      candidates: [
        product('OWNED-1', { tags: ['grip'] }),
        product('AA-5', { rating: 5 }),
        product('BB-2', { rating: 2, tags: ['grip'] }),
      ],
      signals: { lastPurchased: [{ sku: 'OWNED-1' }] },
    });

    expect(skus(picks)).toEqual(['AA-5', 'BB-2']);
  });

  it('keeps a liked category above a heavily revisited product elsewhere', () => {
    const picks = pickFor({
      candidates: [product('TR-102'), product('NU-201', { category: 'Nutrition' })],
      signals: {
        likes: [{ sku: 'TR-101', category: 'Trail Running' }],
        mostViewed: [{ sku: 'NU-201', views: 8, weight: 0.2 }],
      },
    });

    expect(skus(picks)[0]).toBe('TR-102');
  });

  it('puts a revisited product above a better-rated one in a stronger category', () => {
    const picks = pickFor({
      candidates: [product('TR-102'), product('NU-201', { category: 'Nutrition', rating: 5 })],
      signals: { likes: [{ sku: 'NU-201' }], mostViewed: [{ sku: 'TR-102', views: 8 }] },
    });

    expect(skus(picks)[0]).toBe('TR-102');
  });

  it('stops counting views once the revisit boost saturates', () => {
    const picks = pickFor({
      candidates: [product('AA-1'), product('BB-2')],
      signals: {
        mostViewed: [
          { sku: 'AA-1', views: 7 },
          { sku: 'BB-2', views: 30 },
        ],
      },
    });

    expect(skus(picks)).toEqual(['AA-1', 'BB-2']);
  });
});

describe('the score', () => {
  it('maps a rating of 5 onto the full rating term and no further', () => {
    const picks = pickFor({ candidates: [product('AA-1', { rating: 5 })] });

    expect(picks[0]?.score).toBe(1.2);
  });
});

describe('the stated basis', () => {
  const basisOf = (sku: string, overrides: Partial<TrackingInputDraft>) =>
    pickFor(overrides).find((pick) => pick.product.sku === sku)?.basis;

  it('claims most_viewed only for something actually viewed', () => {
    expect(basisOf('TR-102', { signals: { mostViewed: [{ sku: 'TR-102', views: 2 }] } })).toBe(
      'most_viewed',
    );
  });

  it('claims similar_to_current for the category being browsed', () => {
    expect(
      basisOf('TR-101', { context: { surface: 'pdp', currentCategory: 'Trail Running' } }),
    ).toBe('similar_to_current');
  });

  it('claims liked_category when the signals favour it', () => {
    expect(basisOf('TR-102', { signals: { likes: [{ sku: 'TR-101' }] } })).toBe('liked_category');
  });

  it('claims complements_cart only when something is in the cart', () => {
    expect(basisOf('NU-201', { signals: { cart: [{ sku: 'TR-101' }] } })).toBe('complements_cart');
  });

  it('prefers most_viewed over similar_to_current when both hold', () => {
    expect(
      basisOf('TR-102', {
        context: { surface: 'pdp', currentCategory: 'Trail Running' },
        signals: { mostViewed: [{ sku: 'TR-102', views: 4 }] },
      }),
    ).toBe('most_viewed');
  });

  it('prefers liked_category over complements_cart when both hold', () => {
    expect(
      basisOf('TR-102', { signals: { likes: [{ sku: 'TR-101' }], cart: [{ sku: 'TR-101' }] } }),
    ).toBe('liked_category');
  });

  it('claims popular for a category the shopper barely engaged with', () => {
    expect(
      basisOf('TR-102', {
        signals: { likes: [{ sku: 'NU-201' }, { sku: 'TR-101', weight: 0.2 }] },
      }),
    ).toBe('popular');
  });

  it('claims nothing about a shopper it knows nothing about', () => {
    for (const pick of pickFor()) {
      expect(pick.basis).toBe('popular');
      expect(pick.reason).toBe(`From ${pick.product.category}`);
    }
  });

  it('gives every pick a reason to go with the basis', () => {
    for (const pick of pickFor({ signals: { likes: [{ sku: 'TR-101' }] } })) {
      expect(pick.reason.length).toBeGreaterThan(0);
    }
  });
});

describe('a host that brings its own ranking', () => {
  const CANDIDATES = [
    { sku: 'Z-9', title: 'Last alphabetically, first by the shop', category: 'Trail', price: 10 },
    { sku: 'A-1', title: 'First alphabetically', category: 'Trail', price: 20, rating: 5 },
    { sku: 'M-5', title: 'In the middle', category: 'Trail', price: 30 },
  ];

  const inputFor = (overrides: Record<string, unknown> = {}) =>
    parseTrackingInput({
      user: { id: 'shopper-1' },
      context: { surface: 'pdp' },
      candidates: CANDIDATES,
      ...overrides,
    });

  it('keeps the order it was sent', () => {
    const input = inputFor();
    const picks = selectProducts(input, buildDigest(input), { rank: 'given' });

    expect(picks.map((pick) => pick.product.sku)).toEqual(['Z-9', 'A-1', 'M-5']);
  });

  it('scores instead when nothing is asked for, which is the default', () => {
    const input = inputFor();
    const byScore = selectProducts(input, buildDigest(input));

    expect(byScore.map((pick) => pick.product.sku)).not.toEqual(['Z-9', 'A-1', 'M-5']);
    expect(byScore[0]?.product.sku).toBe('A-1');
  });

  it('still drops what the shopper must not be shown, in either order', () => {
    const input = inputFor({ signals: { cart: [{ sku: 'Z-9', at: Date.now() }] } });
    const picks = selectProducts(input, buildDigest(input), { rank: 'given' });

    expect(picks.map((pick) => pick.product.sku)).toEqual(['A-1', 'M-5']);
  });

  it('uses the reason the shop supplied, and its basis stays verifiable', () => {
    const input = parseTrackingInput({
      user: { id: 'shopper-1' },
      context: { surface: 'pdp' },
      candidates: [
        { ...CANDIDATES[0]!, reason: 'Bought together with your boots' },
        CANDIDATES[1]!,
      ],
    });
    const picks = selectProducts(input, buildDigest(input), { rank: 'given' });

    expect(picks[0]?.reason).toBe('Bought together with your boots');
    expect(picks[1]?.reason).not.toBe('Bought together with your boots');
  });
});

describe('variants of one product', () => {
  const inputWith = (
    candidates: ReturnType<typeof product>[],
    overrides: Partial<TrackingInputDraft> = {},
  ) =>
    parseTrackingInput({
      user: { id: 'shopper-1' },
      context: { surface: 'pdp' },
      candidates,
      ...overrides,
    });

  const STRIDER = [
    product('STR-BLK', { itemGroupId: 'STRIDER-40', rating: 4.7 }),
    product('TMP-BLK', { rating: 4.5 }),
    product('STR-WHT', { itemGroupId: 'STRIDER-40', rating: 4.7 }),
    product('GLD-GRY', { rating: 4.4 }),
  ];

  it('keeps the best-scored variant of a group and drops the rest', () => {
    const input = inputWith(STRIDER, { signals: { mostViewed: [{ sku: 'STR-WHT', views: 3 }] } });

    expect(skus(selectProducts(input, buildDigest(input)))).toEqual([
      'STR-WHT',
      'TMP-BLK',
      'GLD-GRY',
    ]);
  });

  it('keeps the first variant sent under rank given, and the rest keep their order', () => {
    const input = inputWith(STRIDER);

    expect(skus(selectProducts(input, buildDigest(input), { rank: 'given' }))).toEqual([
      'STR-BLK',
      'TMP-BLK',
      'GLD-GRY',
    ]);
  });

  it('moves on to the next variant when the first one cannot be shown', () => {
    const input = inputWith(STRIDER, { signals: { cart: [{ sku: 'STR-BLK' }] } });

    expect(skus(selectProducts(input, buildDigest(input), { rank: 'given' }))).toEqual([
      'TMP-BLK',
      'STR-WHT',
      'GLD-GRY',
    ]);
  });

  it('puts a due variant in the place of its group, ranked by signals', () => {
    const input = inputWith(STRIDER, {
      signals: {
        mostViewed: [{ sku: 'STR-BLK', views: 3 }],
        lastPurchased: [{ sku: 'STR-WHT', buyAgain: true }],
      },
    });

    expect(skus(selectProducts(input, buildDigest(input)))).toEqual([
      'STR-WHT',
      'TMP-BLK',
      'GLD-GRY',
    ]);
  });

  it('puts a due variant in the place of its group under rank given', () => {
    const input = inputWith(STRIDER, {
      signals: { lastPurchased: [{ sku: 'STR-WHT', buyAgain: true }] },
    });

    expect(skus(selectProducts(input, buildDigest(input), { rank: 'given' }))).toEqual([
      'STR-WHT',
      'TMP-BLK',
      'GLD-GRY',
    ]);
  });

  it('keeps the first due variant when two in a group are due', () => {
    const input = inputWith(STRIDER, {
      signals: {
        lastPurchased: [
          { sku: 'STR-WHT', buyAgain: true },
          { sku: 'STR-BLK', buyAgain: true },
        ],
      },
    });

    expect(skus(selectProducts(input, buildDigest(input), { rank: 'given' }))).toEqual([
      'STR-BLK',
      'TMP-BLK',
      'GLD-GRY',
    ]);
  });

  it.each([
    [
      'disliked',
      { dislikes: [{ sku: 'STR-WHT' }], lastPurchased: [{ sku: 'STR-WHT', buyAgain: true }] },
    ],
    [
      'in the cart',
      { cart: [{ sku: 'STR-WHT' }], lastPurchased: [{ sku: 'STR-WHT', buyAgain: true }] },
    ],
    [
      'bought again without the flag',
      { lastPurchased: [{ sku: 'STR-WHT', buyAgain: true }, { sku: 'STR-WHT' }] },
    ],
  ])("never puts a due variant that is %s in its group's place", (_label, signals) => {
    const input = inputWith(STRIDER, { signals });

    expect(skus(selectProducts(input, buildDigest(input), { rank: 'given' }))).toEqual([
      'STR-BLK',
      'TMP-BLK',
      'GLD-GRY',
    ]);
  });

  it("puts a due variant in its group's place even when it scores lower than the next product", () => {
    const input = inputWith(
      [
        product('STR-BLK', { itemGroupId: 'STRIDER-40', rating: 4.7 }),
        product('TMP-BLK', { rating: 4.5 }),
        product('STR-WHT', { itemGroupId: 'STRIDER-40', rating: 4 }),
      ],
      {
        signals: {
          mostViewed: [{ sku: 'STR-BLK', views: 3 }],
          lastPurchased: [{ sku: 'STR-WHT', buyAgain: true }],
        },
      },
    );

    expect(skus(selectProducts(input, buildDigest(input)))).toEqual(['STR-WHT', 'TMP-BLK']);
  });

  it('never merges products that carry no group', () => {
    const input = inputWith([product('A-1'), product('A-2', { itemGroupId: 'A' }), product('A-3')]);

    expect(skus(selectProducts(input, buildDigest(input), { rank: 'given' }))).toEqual([
      'A-1',
      'A-2',
      'A-3',
    ]);
  });

  it('excludes sibling variants of the viewed group only when currentItemGroupId is set', () => {
    const explicit = inputWith(STRIDER, {
      context: { surface: 'pdp', currentSku: 'STR-NVY', currentItemGroupId: 'STRIDER-40' },
    });
    const withoutGroupOptOut = inputWith(STRIDER, {
      context: { surface: 'pdp', currentSku: 'STR-BLK' },
    });

    expect(skus(selectProducts(explicit, buildDigest(explicit)))).toEqual(['TMP-BLK', 'GLD-GRY']);
    expect(skus(selectProducts(withoutGroupOptOut, buildDigest(withoutGroupOptOut)))).toContain(
      'STR-WHT',
    );
    expect(skus(selectProducts(withoutGroupOptOut, buildDigest(withoutGroupOptOut)))).not.toContain(
      'STR-BLK',
    );
  });
});

describe('purchases the host marked as due', () => {
  const due = { sku: 'TR-101', buyAgain: true };

  it('can pick a purchase flagged buyAgain', () => {
    expect(skus(pickFor({ signals: { lastPurchased: [due] } }))).toContain('TR-101');
  });

  it('treats buyAgain false the same as no flag', () => {
    expect(
      skus(pickFor({ signals: { lastPurchased: [{ sku: 'TR-101', buyAgain: false }] } })),
    ).not.toContain('TR-101');
  });

  it.each([
    ['flagged first', [due, { sku: 'TR-101' }]],
    ['flagged last', [{ sku: 'TR-101' }, due]],
  ])('keeps a SKU out when one of its purchases is not flagged, %s', (_label, lastPurchased) => {
    expect(skus(pickFor({ signals: { lastPurchased } }))).not.toContain('TR-101');
  });

  it.each([
    ['disliked', { signals: { lastPurchased: [due], dislikes: [{ sku: 'TR-101' }] } }],
    ['in the cart', { signals: { lastPurchased: [due], cart: [{ sku: 'TR-101' }] } }],
    [
      'the product being viewed',
      { signals: { lastPurchased: [due] }, context: { surface: 'pdp', currentSku: 'TR-101' } },
    ],
    [
      'out of stock',
      {
        signals: { lastPurchased: [due] },
        candidates: [product('TR-101', { isInStock: false }), product('TR-102')],
      },
    ],
  ])('still never picks a flagged purchase that is %s', (_label, overrides) => {
    expect(skus(pickFor(overrides))).not.toContain('TR-101');
  });

  it.each([
    [3, ['TR-102', 'TR-101', 'NU-201']],
    [5, ['TR-101', 'TR-102', 'NU-201']],
  ])('ranks a due product rated %i by its score alone', (rating, order) => {
    const picks = pickFor({
      candidates: [
        product('TR-101', { rating }),
        product('TR-102', { rating: 4 }),
        product('NU-201', { category: 'Nutrition' }),
      ],
      signals: { lastPurchased: [due] },
    });

    expect(skus(picks)).toEqual(order);
  });

  it('keeps the order it was sent under rank given', () => {
    const input = parseTrackingInput({
      user: { id: 'shopper-1' },
      context: { surface: 'pdp' },
      candidates: [
        product('TR-101'),
        product('TR-102'),
        product('NU-201', { category: 'Nutrition' }),
      ],
      signals: { lastPurchased: [{ sku: 'TR-102', buyAgain: true }] },
    });

    expect(skus(selectProducts(input, buildDigest(input), { rank: 'given' }))).toEqual([
      'TR-101',
      'TR-102',
      'NU-201',
    ]);
  });

  it('says the shopper bought it before, ahead of any other reason', () => {
    const picks = pickFor({
      signals: { lastPurchased: [due], mostViewed: [{ sku: 'TR-101', views: 3 }] },
    });
    const pick = picks.find((candidate) => candidate.product.sku === 'TR-101');

    expect(pick?.basis).toBe('popular');
    expect(pick?.reason).toBe('You bought this before');
  });

  it('keeps the reason the host supplied', () => {
    const picks = pickFor({
      candidates: [product('TR-101', { reason: 'Staff pick' }), product('TR-102')],
      signals: { lastPurchased: [due] },
    });

    expect(picks.find((pick) => pick.product.sku === 'TR-101')?.reason).toBe('Staff pick');
  });

  it('gives the line to a purchase older than the digest keeps', () => {
    const bought = Array.from({ length: 9 }, (_, index) => ({
      sku: `BUY-${index + 1}`,
      at: 1_700_000_000_000 + index,
      buyAgain: true,
    }));
    const picks = pickFor({
      candidates: bought.map((purchase) => product(purchase.sku)),
      signals: { lastPurchased: bought },
    });

    expect(picks.find((pick) => pick.product.sku === 'BUY-1')?.reason).toBe(
      'You bought this before',
    );
  });
});
