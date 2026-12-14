import { columnsFor, type GeneratedSpec, type ProductReference } from './component-spec.js';
import type { SignalDigest } from './signal-digest.js';
import { selectProducts, type SelectOptions } from './product-selection.js';
import type { TrackingInput } from './tracking-input.js';

const MIN_PICKS_FOR_A_FEATURED_LEAD = 3;

function headlineFor(
  digest: SignalDigest,
  isRebuyRow: boolean,
): { headline: string; subheadline: string | null } {
  if (isRebuyRow) {
    return { headline: 'Buy it again', subheadline: null };
  }
  if (digest.isColdStart) {
    return { headline: 'You might also like', subheadline: null };
  }
  if (digest.cartSkus.length > 0) {
    return { headline: 'Goes with your cart', subheadline: null };
  }
  const topCategory = digest.categoryAffinity[0]?.category;
  if (topCategory) {
    return { headline: 'Picked for you', subheadline: `More from ${topCategory}` };
  }
  return { headline: 'You might also like', subheadline: null };
}

export function buildFallbackSpec(
  input: TrackingInput,
  digest: SignalDigest,
  options: SelectOptions = {},
): GeneratedSpec {
  const picks = selectProducts(input, digest, options).slice(0, digest.maxItems);
  const bought = new Set(input.signals.lastPurchased.map((signal) => signal.sku));
  const isRebuyRow = picks.length > 0 && picks.every((pick) => bought.has(pick.product.sku));
  const { headline, subheadline } = headlineFor(digest, isRebuyRow);
  const isLeadFeatured = picks.length >= MIN_PICKS_FOR_A_FEATURED_LEAD;
  const items: ProductReference[] = picks.map((pick, index) => ({
    sku: pick.product.sku,
    basis: pick.basis,
    reason: pick.reason,
    badge: null,
    emphasis: index === 0 && isLeadFeatured ? 'featured' : 'normal',
  }));

  return {
    tone: 'neutral',
    headline,
    subheadline,
    blocks:
      items.length === 0
        ? []
        : [{ kind: 'grid', title: null, columns: columnsFor(items.length, 4), items }],
    rationale:
      options.rank === 'given'
        ? 'Deterministic: kept in the order the candidates were sent.'
        : 'Deterministic: ranked by category interest (the browsed category counts too), views, rating and shared tags.',
  };
}
