import { describe, expect, it } from 'vitest';
import type { GeneratedSpec } from './component-spec.js';
import { buildDigest } from './signal-digest.js';
import { buildFallbackSpec } from './fallback-component.js';
import type { SelectOptions } from './product-selection.js';
import { reconcileSpec } from './reconciliation.js';
import { parseTrackingInput, type TrackingInputDraft } from './tracking-input.js';

const product = (sku: string, overrides: Record<string, unknown> = {}) => ({
  sku,
  title: `Product ${sku}`,
  category: 'Trail Running',
  price: 100,
  ...overrides,
});

const FOUR = [product('TR-101'), product('TR-102'), product('TR-103'), product('NU-201')];

function build(overrides: Partial<TrackingInputDraft> = {}, options: SelectOptions = {}) {
  const input = parseTrackingInput({
    user: { id: 'shopper-1' },
    context: { surface: 'pdp' },
    candidates: FOUR,
    ...overrides,
  });
  const digest = buildDigest(input);
  return { spec: buildFallbackSpec(input, digest, options), input, digest };
}

const gridOf = (spec: GeneratedSpec) => {
  const [block] = spec.blocks;
  if (block && block.kind !== 'grid') throw new Error('expected a grid');
  return block;
};

describe('the deterministic component', () => {
  it('renders nothing rather than an empty region when nothing is eligible', () => {
    const { spec } = build({ candidates: [product('TR-101', { isInStock: false })] });

    expect(spec.blocks).toEqual([]);
  });

  it('respects the item budget', () => {
    const { spec } = build({ context: { surface: 'pdp', maxItems: 2 } });

    expect(gridOf(spec)?.items).toHaveLength(2);
  });

  it.each([
    [1, 2],
    [2, 2],
    [3, 3],
    [4, 4],
  ])('lays %i products out in %i columns', (itemCount, columns) => {
    const { spec } = build({
      candidates: FOUR.slice(0, itemCount),
      context: { surface: 'pdp', maxItems: itemCount },
    });

    expect(gridOf(spec)?.columns).toBe(columns);
  });

  it('features a lead product only when something follows it', () => {
    const few = build({ candidates: FOUR.slice(0, 2), context: { surface: 'pdp', maxItems: 2 } });
    const many = build({ context: { surface: 'pdp', maxItems: 4 } });

    expect(gridOf(few.spec)?.items[0]?.emphasis).toBe('normal');
    expect(gridOf(many.spec)?.items[0]?.emphasis).toBe('featured');
  });

  it.each([
    ['a first-time visitor', {}, 'You might also like'],
    ['a shopper with a cart', { signals: { cart: [{ sku: 'TR-101' }] } }, 'Goes with your cart'],
    ['a shopper with history', { signals: { likes: [{ sku: 'TR-101' }] } }, 'Picked for you'],
  ])('greets %s with the right headline', (_label, overrides, headline) => {
    expect(build(overrides).spec.headline).toBe(headline);
  });

  it('says in the rationale which path produced it', () => {
    expect(build().spec.rationale).toContain('Deterministic');
  });

  it.each([
    ['a first-time visitor', {}],
    [
      'a first-time visitor on a category page',
      { context: { surface: 'pdp', currentCategory: 'Trail Running' } },
    ],
    ['a shopper with history', { signals: { likes: [{ sku: 'TR-101' }] } }],
  ])('names the signals ranking for %s', (_label, overrides) => {
    const signals =
      'Deterministic: ranked by category interest (the browsed category counts too), views, rating and shared tags.';

    expect(build(overrides).spec.rationale).toBe(signals);
    expect(build(overrides, { rank: 'signals' }).spec.rationale).toBe(signals);
  });

  it('names the order the host sent under rank given', () => {
    expect(build({}, { rank: 'given' }).spec.rationale).toBe(
      'Deterministic: kept in the order the candidates were sent.',
    );
  });
});

describe('survives its own reconciliation', () => {
  it.each([
    ['a first-time visitor', {}],
    ['a shopper with likes', { signals: { likes: [{ sku: 'TR-101' }] } }],
    ['a shopper with a cart', { signals: { cart: [{ sku: 'TR-101' }] } }],
    ['a shopper with views', { signals: { mostViewed: [{ sku: 'TR-102', views: 5 }] } }],
    ['a shopper with dislikes', { signals: { dislikes: [{ sku: 'TR-101' }] } }],
    [
      'a shopper browsing a category',
      { context: { surface: 'pdp', currentCategory: 'Trail Running' } },
    ],
    ['a shopper on a product page', { context: { surface: 'pdp', currentSku: 'TR-101' } }],
    [
      'a shopper with a due purchase',
      { signals: { lastPurchased: [{ sku: 'TR-101', buyAgain: true }] } },
    ],
    [
      'a shopper whose every pick is due',
      {
        candidates: [product('TR-101'), product('TR-102')],
        signals: {
          lastPurchased: [
            { sku: 'TR-101', buyAgain: true },
            { sku: 'TR-102', buyAgain: true },
          ],
        },
      },
    ],
    [
      'a shopper who bought the same product twice, one of them due',
      { signals: { lastPurchased: [{ sku: 'TR-101', buyAgain: true }, { sku: 'TR-101' }] } },
    ],
    [
      'a shopper with everything at once',
      {
        context: { surface: 'pdp', currentSku: 'TR-101', currentCategory: 'Trail Running' },
        signals: {
          likes: [{ sku: 'TR-102' }],
          cart: [{ sku: 'TR-103' }],
          mostViewed: [{ sku: 'NU-201', views: 3 }],
        },
      },
    ],
  ])('reconciles with no violations for %s', (_label, overrides) => {
    const { spec, input, digest } = build(overrides);
    const result = reconcileSpec(spec, input, digest);

    expect(result.violations).toEqual([]);
  });

  it('is unchanged by reconciliation, not merely accepted by it', () => {
    const { spec, input, digest } = build({ signals: { likes: [{ sku: 'TR-101' }] } });

    expect(reconcileSpec(spec, input, digest).spec).toEqual(spec);
  });

  it('is isUsable whenever it produced anything at all', () => {
    const { spec, input, digest } = build();

    expect(reconcileSpec(spec, input, digest).isUsable).toBe(true);
  });
});

describe('variants of one product', () => {
  it('shows one product from each group', () => {
    const { spec } = build({
      candidates: [
        product('TR-101', { itemGroupId: 'TR-1' }),
        product('TR-102', { itemGroupId: 'TR-1' }),
        product('TR-103'),
        product('NU-201', { category: 'Nutrition' }),
      ],
    });

    expect(gridOf(spec)?.items.map((item) => item.sku)).toEqual(['NU-201', 'TR-101', 'TR-103']);
  });
});

describe('a row of purchases the host marked as due', () => {
  const flaggedOrNot = (buyAgain: boolean) => (sku: string) =>
    buyAgain ? { sku, buyAgain } : { sku };

  it('says buy it again when every pick is a due purchase', () => {
    const { spec } = build({
      candidates: [product('TR-101'), product('TR-102')],
      signals: {
        lastPurchased: ['TR-101', 'TR-102'].map(flaggedOrNot(true)),
        cart: [{ sku: 'CP-401' }],
      },
    });

    expect(spec.headline).toBe('Buy it again');
    expect(spec.subheadline).toBeNull();
    expect(gridOf(spec)?.items.map((item) => item.reason)).toEqual([
      'You bought this before',
      'You bought this before',
    ]);
  });

  it('keeps the usual headline when only some picks are due purchases', () => {
    const headlineWith = (buyAgain: boolean) =>
      build({
        candidates: FOUR.slice(0, 3),
        signals: { lastPurchased: ['TR-101'].map(flaggedOrNot(buyAgain)) },
      }).spec;

    expect(gridOf(headlineWith(true))?.items.map((item) => item.sku)).toContain('TR-101');
    expect(headlineWith(true).headline).toBe(headlineWith(false).headline);
    expect(headlineWith(true).subheadline).toBe(headlineWith(false).subheadline);
  });

  it('reads every purchase, not just the newest eight', () => {
    const bought = Array.from({ length: 9 }, (_, index) => ({
      sku: `BUY-${index + 1}`,
      at: 1_700_000_000_000 + index,
      buyAgain: true,
    }));
    const { spec } = build(
      {
        candidates: bought.map((purchase) => product(purchase.sku)),
        signals: { lastPurchased: bought },
      },
      { rank: 'given' },
    );

    expect(gridOf(spec)?.items.map((item) => item.sku)).toEqual([
      'BUY-1',
      'BUY-2',
      'BUY-3',
      'BUY-4',
    ]);
    expect(spec.headline).toBe('Buy it again');
  });

  it('judges the row by what is shown, after the item budget', () => {
    const row = (maxItems: number) =>
      build(
        {
          candidates: [product('TR-101'), product('TR-102')],
          context: { surface: 'pdp', maxItems },
          signals: { lastPurchased: [{ sku: 'TR-101', buyAgain: true }] },
        },
        { rank: 'given' },
      ).spec;

    expect(row(1).headline).toBe('Buy it again');
    expect(row(2).headline).not.toBe('Buy it again');
  });

  it('keeps the usual headline when nothing can be shown', () => {
    const headlineWith = (buyAgain: boolean) =>
      build({
        candidates: [product('TR-101', { isInStock: false })],
        signals: { lastPurchased: ['TR-101'].map(flaggedOrNot(buyAgain)) },
      }).spec;

    expect(headlineWith(true).blocks).toEqual([]);
    expect(headlineWith(true).headline).not.toBe('Buy it again');
    expect(headlineWith(true).headline).toBe(headlineWith(false).headline);
  });
});
