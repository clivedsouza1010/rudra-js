import {
  MAX_COHORT_HISTORY,
  NO_FACTS,
  hostFacts,
  knownHistory,
  unbackedAcrossFields,
  unbackedClaim,
  type HistoryKind,
  type HostFacts,
  type ScreeningPhrases,
} from './claim-screening.js';
import {
  columnsFor,
  type Block,
  type GeneratedSpec,
  type ProductReference,
  type RecommendationBasis,
} from './component-spec.js';
import { MAX_CANDIDATES } from './model-prompt.js';
import { categoriesTouchedBySignals, countViewsBySku, type SignalDigest } from './signal-digest.js';
import { FIELD_LIMITS, type Bundle, type Product, type TrackingInput } from './tracking-input.js';

const CLAMP = {
  headline: 90,
  subheadline: 140,
  blockTitle: 80,
  reason: FIELD_LIMITS.reason,
  badge: 24,
  ctaLabel: 32,
  bannerText: 160,
  copyBody: 420,
  rationale: 300,
  violationSku: 32,
} as const;

export const MAX_BLOCKS = 4;

export interface ReconcileResult {
  spec: GeneratedSpec;
  isUsable: boolean;
  violations: string[];
}

export interface CacheabilityResult {
  isCacheable: boolean;
  violations: string[];
}

function clamp(value: string, limit: number): string {
  const collapsed = value.trim().replace(/\s+/g, ' ');
  if (collapsed.length <= limit) return collapsed;

  const cut = collapsed.slice(0, limit - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[.,;:!?-]+$/, '')}…`;
}

function blockedForBundles(input: TrackingInput): Set<string> {
  const blocked = new Set<string>();
  for (const signal of input.signals.dislikes) blocked.add(signal.sku);
  const currentSku = input.context.currentSku;
  if (currentSku) blocked.add(currentSku);
  const currentGroup =
    input.context.currentItemGroupId ??
    (currentSku === undefined
      ? undefined
      : input.candidates.find((product) => product.sku === currentSku)?.itemGroupId);
  if (currentGroup !== undefined) {
    for (const product of input.candidates) {
      if (product.itemGroupId === currentGroup) blocked.add(product.sku);
    }
  }
  return blocked;
}

export function blockedForPicks(input: TrackingInput): Set<string> {
  const blocked = blockedForBundles(input);
  for (const signal of input.signals.lastPurchased) {
    if (!signal.buyAgain) blocked.add(signal.sku);
  }
  for (const signal of input.signals.cart) blocked.add(signal.sku);
  return blocked;
}

function inStockSkus(input: TrackingInput): Set<string> {
  const skus = new Set<string>();
  for (const product of input.candidates) {
    if (product.isInStock) skus.add(product.sku);
  }
  return skus;
}

interface Run {
  readonly allowed: ReadonlySet<string>;
  readonly blockedForPicks: ReadonlySet<string>;
  readonly blockedForBundles: ReadonlySet<string>;
  readonly products: ReadonlyMap<string, Product>;
  readonly digest: SignalDigest;
  readonly viewedSkus: ReadonlyMap<string, number>;
  readonly engaged: ReadonlySet<string>;
  readonly bundles: readonly Bundle[];
  readonly ourReasons: ReadonlyMap<string, string>;
  readonly facts: HostFacts;
  readonly history: ReadonlySet<HistoryKind>;
  readonly phrases: ScreeningPhrases | undefined;
  placed: Set<string>;
  placedGroups: Set<string>;
  remaining: number;
  violations: string[];
}

function startRun(
  input: TrackingInput,
  digest: SignalDigest,
  ourReasons: ReadonlyMap<string, string>,
  told: SignalDigest,
  phrases?: ScreeningPhrases,
): Run {
  return {
    allowed: inStockSkus(input),
    blockedForPicks: blockedForPicks(input),
    blockedForBundles: blockedForBundles(input),
    products: new Map(input.candidates.map((product) => [product.sku, product])),
    digest,
    viewedSkus: countViewsBySku(input.signals.mostViewed),
    engaged: categoriesTouchedBySignals(input),
    bundles: input.bundles,
    ourReasons,
    facts: hostFacts(input),
    history: knownHistory(told, digest),
    phrases,
    placed: new Set(),
    placedGroups: new Set(),
    remaining: digest.maxItems,
    violations: [],
  };
}

function verifyBasis(basis: RecommendationBasis, product: Product, run: Run): boolean {
  const { digest } = run;
  switch (basis) {
    case 'most_viewed':
      return (run.viewedSkus.get(product.sku) ?? 0) > 0;
    case 'complements_cart':
      return digest.cartSkus.length > 0;
    case 'complements_purchase':
      return digest.purchasedSkus.some((sku) => sku !== product.sku);
    case 'liked_category':
      return (
        run.engaged.has(product.category) &&
        digest.categoryAffinity.some((affinity) => affinity.category === product.category)
      );
    case 'similar_to_current':
      return digest.currentCategory === product.category;
    case 'popular':
      return true;
  }
}

function groupOf(sku: string, run: Run): string | undefined {
  return run.products.get(sku)?.itemGroupId;
}

function place(run: Run, sku: string): void {
  run.placed.add(sku);
  const group = groupOf(sku, run);
  if (group !== undefined) run.placedGroups.add(group);
  run.remaining -= 1;
}

function isGroupPlaced(sku: string, run: Run): boolean {
  const group = groupOf(sku, run);
  return group !== undefined && run.placedGroups.has(group);
}

function screenClaim(
  value: string | null,
  limit: number,
  field: string,
  run: Run,
  facts: readonly string[] = run.facts.pooled,
): string | null {
  if (value === null) return null;

  const clamped = clamp(value, limit);
  if (clamped.length === 0) return null;

  const kind = unbackedClaim(value, clamped, facts, run.history, run.phrases);
  if (kind === null) return clamped;

  run.violations.push(`unverifiable-claim:${kind}:${field}`);
  return null;
}

function screenRequired(value: string, limit: number, field: string, run: Run): string {
  return screenClaim(value, limit, field, run) ?? '';
}

function screenFollower(
  leading: string,
  follower: string | null,
  field: string,
  run: Run,
): string | null {
  if (follower === null || leading.length === 0) return follower;

  const kind = unbackedAcrossFields(leading, follower, run.history, run.phrases);
  if (kind === null) return follower;

  run.violations.push(`unverifiable-claim:${kind}:${field}`);
  return null;
}

function screenLeader(
  leader: string | null,
  following: string,
  field: string,
  run: Run,
): string | null {
  if (leader === null || following.length === 0) return leader;

  const kind = unbackedAcrossFields(leader, following, run.history, run.phrases);
  if (kind === null) return leader;

  run.violations.push(`unverifiable-claim:${kind}:${field}`);
  return null;
}

function rejectionFor(sku: string, run: Run): string | null {
  const named = clamp(sku, CLAMP.violationSku);
  if (!run.allowed.has(sku)) return `unknown-sku:${named}`;
  if (run.blockedForPicks.has(sku)) return `blocked-sku:${named}`;
  if (run.placed.has(sku)) return `duplicate-sku:${named}`;
  if (isGroupPlaced(sku, run)) return `duplicate-group:${named}`;
  if (run.remaining <= 0) return `budget:dropped:${named}`;
  return null;
}

function takeSlot(sku: string, run: Run): string | null {
  const rejection = rejectionFor(sku, run);
  if (rejection !== null) {
    run.violations.push(rejection);
    return null;
  }
  place(run, sku);
  return sku;
}

function reconcileItems(items: ProductReference[], run: Run): ProductReference[] {
  const kept: ProductReference[] = [];

  for (const item of items) {
    if (takeSlot(item.sku, run) === null) continue;

    const product = run.products.get(item.sku);
    if (!product) continue;

    if (!verifyBasis(item.basis, product, run)) {
      run.violations.push(`unsupported-basis:${item.basis}:${item.sku}`);
      kept.push({
        sku: item.sku,
        basis: 'popular',
        reason: null,
        badge: null,
        emphasis: item.emphasis,
      });
      continue;
    }

    const own = run.facts.bySku.get(item.sku) ?? NO_FACTS;
    const ownReason = run.ourReasons.get(item.sku);
    const isOurReason = item.reason !== null && ownReason === item.reason;
    const reason =
      item.reason !== null && ownReason === item.reason
        ? clamp(item.reason, CLAMP.reason) || null
        : screenClaim(item.reason, CLAMP.reason, `reason:${item.sku}`, run, own);
    let badge = screenClaim(item.badge, CLAMP.badge, `badge:${item.sku}`, run, own);
    if (badge !== null && reason !== null && !isOurReason) {
      const splitKind =
        unbackedAcrossFields(badge, reason, run.history, run.phrases) ??
        unbackedAcrossFields(reason, badge, run.history, run.phrases);
      if (splitKind !== null) {
        run.violations.push(`unverifiable-claim:${splitKind}:badge:${item.sku}`);
        badge = null;
      }
    }

    kept.push({ sku: item.sku, basis: item.basis, reason, badge, emphasis: item.emphasis });
  }

  return kept;
}

interface BundleFit {
  cartHits: number;
  viewedHits: number;
  categoryHits: number;
}

function fitOf(
  bundle: Bundle,
  digest: SignalDigest,
  viewedSkus: ReadonlyMap<string, number>,
  products: ReadonlyMap<string, Product>,
): BundleFit {
  const fit: BundleFit = { cartHits: 0, viewedHits: 0, categoryHits: 0 };
  for (const sku of bundle.skus) {
    if (digest.cartSkus.includes(sku)) fit.cartHits += 1;
    else if ((viewedSkus.get(sku) ?? 0) > 0) fit.viewedHits += 1;
    else if (products.get(sku)?.category === digest.currentCategory) fit.categoryHits += 1;
  }
  return fit;
}

function isBetterFit(fit: BundleFit, best: BundleFit | undefined): boolean {
  if (!best) return true;
  if (fit.cartHits !== best.cartHits) return fit.cartHits > best.cartHits;
  if (fit.viewedHits !== best.viewedHits) return fit.viewedHits > best.viewedHits;
  return fit.categoryHits > best.categoryHits;
}

function chooseBundle(run: Run): Bundle | undefined {
  let best: Bundle | undefined;
  let bestFit: BundleFit | undefined;

  for (const bundle of run.bundles) {
    if (bundle.skus.length > run.remaining) continue;

    const isPlaceable = bundle.skus.every(
      (sku) =>
        run.allowed.has(sku) &&
        !run.blockedForBundles.has(sku) &&
        !run.placed.has(sku) &&
        !isGroupPlaced(sku, run),
    );
    if (!isPlaceable) continue;

    const fit = fitOf(bundle, run.digest, run.viewedSkus, run.products);
    if (isBetterFit(fit, bestFit)) {
      best = bundle;
      bestFit = fit;
    }
  }

  return best;
}

export function heroAndSetSkus(
  blocks: Block[],
  input: TrackingInput,
  digest: SignalDigest,
): ReadonlySet<string> {
  const heroes = startRun(input, digest, new Map(), digest);
  let setSkus: readonly string[] | undefined;
  let listAbove = false;

  for (const block of blocks.slice(0, MAX_BLOCKS)) {
    if (block.kind === 'hero' && block.sku !== null) takeSlot(block.sku, heroes);
    if (setSkus !== undefined) continue;
    if (block.kind === 'bundle') setSkus = chooseBundle(heroes)?.skus ?? [];
    if (block.kind === 'grid' || block.kind === 'carousel') listAbove ||= block.items.length > 0;
  }

  const set = setSkus ?? [];
  const setGroups = new Set(set.flatMap((sku) => groupOf(sku, heroes) ?? []));
  const heroesShownBesideSet = [...heroes.placed].filter((sku) => {
    const group = groupOf(sku, heroes);
    return group === undefined || !setGroups.has(group);
  });
  const withSet = new Set([...heroesShownBesideSet, ...set]);
  return listAbove && withSet.size >= digest.maxItems ? heroes.placed : withSet;
}

function joinParts(parts: readonly (string | null)[]): string {
  return parts.filter((part): part is string => part !== null && part.length > 0).join(' ');
}

function reconcileBlock(block: Block, run: Run): Block | null {
  switch (block.kind) {
    case 'hero': {
      const sku = block.sku === null ? null : takeSlot(block.sku, run);
      const headline = screenRequired(block.headline, CLAMP.headline, 'hero-headline', run);
      const body = screenFollower(
        headline,
        screenClaim(block.body, CLAMP.subheadline, 'hero-body', run),
        'hero-body',
        run,
      );
      if (headline.length === 0 && sku === null) {
        run.violations.push('empty-block:hero');
        return null;
      }
      const ctaLabel = screenFollower(
        joinParts([headline, body]),
        screenClaim(block.ctaLabel, CLAMP.ctaLabel, 'hero-cta', run),
        'hero-cta',
        run,
      );
      return {
        kind: 'hero',
        headline,
        body,
        sku,
        ctaLabel,
      };
    }

    case 'grid': {
      const items = reconcileItems(block.items, run);
      if (items.length === 0) {
        run.violations.push('empty-block:grid');
        return null;
      }
      return {
        kind: 'grid',
        title: screenClaim(block.title, CLAMP.blockTitle, 'grid-title', run),
        columns: columnsFor(items.length, block.columns),
        items,
      };
    }

    case 'carousel': {
      const items = reconcileItems(block.items, run);
      if (items.length === 0) {
        run.violations.push('empty-block:carousel');
        return null;
      }
      return {
        kind: 'carousel',
        title: screenClaim(block.title, CLAMP.blockTitle, 'carousel-title', run),
        items,
      };
    }

    case 'banner': {
      const text = screenRequired(block.text, CLAMP.bannerText, 'banner-text', run);
      if (text.length === 0) {
        run.violations.push('empty-block:banner');
        return null;
      }
      const ctaLabel = screenFollower(
        text,
        screenClaim(block.ctaLabel, CLAMP.ctaLabel, 'banner-cta', run),
        'banner-cta',
        run,
      );
      return {
        kind: 'banner',
        tone: block.tone,
        text,
        ctaLabel,
      };
    }

    case 'copy': {
      const body = screenRequired(block.body, CLAMP.copyBody, 'copy-body', run);
      if (body.length === 0) {
        run.violations.push('empty-block:copy');
        return null;
      }
      const title = screenLeader(
        screenClaim(block.title, CLAMP.blockTitle, 'copy-title', run),
        body,
        'copy-title',
        run,
      );
      return {
        kind: 'copy',
        title,
        body,
      };
    }

    case 'bundle': {
      const chosen = chooseBundle(run);
      if (!chosen) {
        run.violations.push('no-bundle');
        return null;
      }

      for (const sku of chosen.skus) place(run, sku);
      const title = screenClaim(block.title, CLAMP.blockTitle, 'bundle-title', run);
      const body = screenFollower(
        title ?? '',
        screenClaim(block.body, CLAMP.subheadline, 'bundle-body', run),
        'bundle-body',
        run,
      );
      const ctaLabel = screenFollower(
        joinParts([title, body]),
        screenClaim(block.ctaLabel, CLAMP.ctaLabel, 'bundle-cta', run),
        'bundle-cta',
        run,
      );
      return {
        kind: 'bundle',
        title,
        body,
        ctaLabel,
        bundleId: chosen.id,
      };
    }
  }
}

function showsAnyProduct(blocks: Block[]): boolean {
  return blocks.some(
    (block) =>
      (block.kind === 'grid' && block.items.length > 0) ||
      (block.kind === 'carousel' && block.items.length > 0) ||
      (block.kind === 'hero' && block.sku !== null) ||
      (block.kind === 'bundle' && block.bundleId !== null),
  );
}

function canShowAnyProductInCohort(blocks: Block[], inStock: ReadonlySet<string>): boolean {
  if (inStock.size === 0) return false;
  const isFullCatalogInPrompt = inStock.size < MAX_CANDIDATES;
  return blocks.some(
    (block) =>
      (block.kind === 'grid' && block.items.length > 0) ||
      (block.kind === 'carousel' && block.items.length > 0) ||
      (block.kind === 'hero' &&
        block.sku !== null &&
        (!isFullCatalogInPrompt || inStock.has(block.sku))) ||
      block.kind === 'bundle',
  );
}

export function checkCohortCacheability(
  generated: GeneratedSpec,
  input: TrackingInput,
  phrases?: ScreeningPhrases,
): CacheabilityResult {
  const violations: string[] = [];
  const inStock = inStockSkus(input);
  const cappedBlocks = generated.blocks.slice(0, MAX_BLOCKS);
  if (inStock.size < MAX_CANDIDATES) {
    for (const block of cappedBlocks) {
      if (block.kind === 'hero' && block.sku !== null && !inStock.has(block.sku)) {
        violations.push(`unknown-sku:${clamp(block.sku, CLAMP.violationSku)}`);
      }
    }
  }
  const hasProducts = canShowAnyProductInCohort(cappedBlocks, inStock);
  const clampedHeadline = clamp(generated.headline, CLAMP.headline);

  let hasHeadline = false;
  if (clampedHeadline.length > 0) {
    const kind = unbackedClaim(
      generated.headline,
      clampedHeadline,
      hostFacts(input).pooled,
      MAX_COHORT_HISTORY,
      phrases,
    );
    if (kind === null) {
      hasHeadline = true;
    } else {
      violations.push(`unverifiable-claim:${kind}:headline`);
    }
  }

  if (!hasProducts) violations.push('unusable:no-products');
  if (!hasHeadline) violations.push('unusable:no-headline');
  return { isCacheable: hasProducts && hasHeadline, violations };
}

export function reconcileSpec(
  generated: GeneratedSpec,
  input: TrackingInput,
  digest: SignalDigest,
  ourReasons: ReadonlyMap<string, string> = new Map(),
  told: SignalDigest = digest,
  phrases?: ScreeningPhrases,
): ReconcileResult {
  const run = startRun(input, digest, ourReasons, told, phrases);

  if (generated.blocks.length > MAX_BLOCKS) {
    run.violations.push(`too-many-blocks:${generated.blocks.length}`);
  }

  const blocks: Block[] = [];
  for (const block of generated.blocks.slice(0, MAX_BLOCKS)) {
    const reconciled = reconcileBlock(block, run);
    if (reconciled !== null) blocks.push(reconciled);
  }

  const headline = screenRequired(generated.headline, CLAMP.headline, 'headline', run);
  const subheadline = screenFollower(
    headline,
    screenClaim(generated.subheadline, CLAMP.subheadline, 'subheadline', run),
    'subheadline',
    run,
  );

  const spec: GeneratedSpec = {
    tone: generated.tone,
    headline,
    subheadline,
    blocks,
    rationale: screenRequired(generated.rationale, CLAMP.rationale, 'rationale', run),
  };

  const hasProducts = showsAnyProduct(blocks);
  if (!hasProducts) run.violations.push('unusable:no-products');
  if (spec.headline.length === 0) run.violations.push('unusable:no-headline');
  const isUsable = hasProducts && spec.headline.length > 0;

  return { spec, isUsable, violations: run.violations };
}
