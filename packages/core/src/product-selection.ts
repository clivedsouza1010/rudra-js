import type { RecommendationBasis } from './component-spec.js';
import { mergeViewsBySku, type SignalDigest } from './signal-digest.js';
import { blockedForPicks } from './reconciliation.js';
import type { Product, TrackingInput } from './tracking-input.js';

export interface ProductPick {
  product: Product;
  basis: RecommendationBasis;
  reason: string;
  score: number;
}

export type RankOrder = 'signals' | 'given';

export interface SelectOptions {
  rank?: RankOrder;
}

const SCORE_WEIGHTS = { category: 3, revisit: 1.5, rating: 1.2, tagOverlap: 0.6 } as const;
const MAX_TAG_OVERLAP = 3;
const UNRATED = 3.5;
const VIEWS_TO_SATURATE = 7;

function engagedTags(input: TrackingInput, digest: SignalDigest): Set<string> {
  const engagedSkus = new Set([
    ...digest.likedSkus,
    ...digest.purchasedSkus,
    ...digest.cartSkus,
    ...digest.topViewed.map((viewed) => viewed.sku),
  ]);

  const tags = new Set<string>();
  for (const product of input.candidates) {
    if (!engagedSkus.has(product.sku)) continue;
    for (const tag of product.tags) tags.add(tag);
  }
  return tags;
}

function basisFor(
  product: Product,
  digest: SignalDigest,
  categoryScore: number,
  revisitScore: number,
  isRebuy: boolean,
): { basis: RecommendationBasis; reason: string } {
  if (isRebuy) {
    return { basis: 'popular', reason: 'You bought this before' };
  }
  if (revisitScore > 0) {
    return { basis: 'most_viewed', reason: 'You looked at this before' };
  }
  if (digest.currentCategory === product.category) {
    return { basis: 'similar_to_current', reason: `More in ${product.category}` };
  }
  if (categoryScore > 0.5) {
    return { basis: 'liked_category', reason: `Based on your interest in ${product.category}` };
  }
  if (digest.cartSkus.length > 0) {
    return { basis: 'complements_cart', reason: 'Goes with what is in your cart' };
  }
  return { basis: 'popular', reason: `From ${product.category}` };
}

export function selectProducts(
  input: TrackingInput,
  digest: SignalDigest,
  options: SelectOptions = {},
): ProductPick[] {
  const affinityByCategory = new Map(
    digest.categoryAffinity.map((affinity) => [affinity.category, affinity.score]),
  );
  const strongestAffinity = Math.max(1, ...affinityByCategory.values());
  const tags = engagedTags(input, digest);
  const excluded = blockedForPicks(input);
  const rebuys = new Set(input.signals.lastPurchased.map((signal) => signal.sku));
  const viewsBySku = new Map(
    mergeViewsBySku(input.signals.mostViewed).map((viewed) => [viewed.sku, viewed.views]),
  );

  const picks: ProductPick[] = [];
  for (const product of input.candidates) {
    if (!product.isInStock || excluded.has(product.sku)) continue;

    const categoryScore = (affinityByCategory.get(product.category) ?? 0) / strongestAffinity;
    const sharedTags = product.tags.filter((tag) => tags.has(tag)).length;
    const ratingScore = (product.rating ?? UNRATED) / 5;
    const views = viewsBySku.get(product.sku) ?? 0;
    const revisitScore = Math.min(1, Math.log2(1 + views) / Math.log2(1 + VIEWS_TO_SATURATE));

    const score =
      categoryScore * SCORE_WEIGHTS.category +
      revisitScore * SCORE_WEIGHTS.revisit +
      ratingScore * SCORE_WEIGHTS.rating +
      Math.min(sharedTags, MAX_TAG_OVERLAP) * SCORE_WEIGHTS.tagOverlap;

    const { basis, reason } = basisFor(
      product,
      digest,
      categoryScore,
      revisitScore,
      rebuys.has(product.sku),
    );
    picks.push({ product, basis, reason: product.reason ?? reason, score });
  }

  if (options.rank === 'given') return onePerGroup(picks, rebuys);

  return onePerGroup(
    picks.toSorted(
      (left, right) =>
        right.score - left.score || left.product.sku.localeCompare(right.product.sku),
    ),
    rebuys,
  );
}

function onePerGroup(picks: ProductPick[], rebuys: Set<string>): ProductPick[] {
  const dueByGroup = new Map<string, ProductPick>();
  for (const pick of picks) {
    const group = pick.product.itemGroupId;
    if (group !== undefined && rebuys.has(pick.product.sku) && !dueByGroup.has(group)) {
      dueByGroup.set(group, pick);
    }
  }

  const seen = new Set<string>();
  return picks.flatMap((pick) => {
    const group = pick.product.itemGroupId;
    if (group === undefined) return [pick];
    if (seen.has(group)) return [];
    seen.add(group);
    return [dueByGroup.get(group) ?? pick];
  });
}
