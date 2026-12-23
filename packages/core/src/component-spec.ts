import { z } from 'zod';
import { FIELD_LIMITS, LOCALE_TAG_PATTERN } from './tracking-input.js';

export const TONES = ['neutral', 'enthusiastic', 'editorial'] as const;

export const BANNER_TONES = ['info', 'promo'] as const;

export const EMPHASIS = ['normal', 'featured'] as const;

export const RECOMMENDATION_BASES = [
  'similar_to_current',
  'most_viewed',
  'complements_cart',
  'complements_purchase',
  'liked_category',
  'popular',
] as const;

export const productReferenceSchema = z.object({
  sku: z.string(),
  basis: z.enum(RECOMMENDATION_BASES),
  reason: z.string().nullable(),
  badge: z.string().nullable(),
  emphasis: z.enum(EMPHASIS),
});
export type ProductReference = z.infer<typeof productReferenceSchema>;
export type RecommendationBasis = (typeof RECOMMENDATION_BASES)[number];

const heroBlockSchema = z.object({
  kind: z.literal('hero'),
  headline: z.string(),
  body: z.string().nullable(),
  sku: z.string().nullable(),
  ctaLabel: z.string().nullable(),
});

const gridBlockSchema = z.object({
  kind: z.literal('grid'),
  title: z.string().nullable(),
  columns: z.union([z.literal(2), z.literal(3), z.literal(4)]),
  items: z.array(productReferenceSchema),
});

export const GRID_COLUMNS = gridBlockSchema.shape.columns.options.map((option) => option.value);

export function columnsFor(count: number, widest: 2 | 3 | 4): 2 | 3 | 4 {
  return Math.min(widest, Math.max(2, count)) as 2 | 3 | 4;
}

const carouselBlockSchema = z.object({
  kind: z.literal('carousel'),
  title: z.string().nullable(),
  items: z.array(productReferenceSchema),
});

const bannerBlockSchema = z.object({
  kind: z.literal('banner'),
  tone: z.enum(BANNER_TONES),
  text: z.string(),
  ctaLabel: z.string().nullable(),
});

const copyBlockSchema = z.object({
  kind: z.literal('copy'),
  title: z.string().nullable(),
  body: z.string(),
});

const bundleBlockSchema = z.object({
  kind: z.literal('bundle'),
  title: z.string().nullable(),
  body: z.string().nullable(),
  ctaLabel: z.string().nullable(),
  bundleId: z.string().nullable(),
});

export const blockSchema = z.discriminatedUnion('kind', [
  heroBlockSchema,
  gridBlockSchema,
  carouselBlockSchema,
  bannerBlockSchema,
  copyBlockSchema,
  bundleBlockSchema,
]);
export type Block = z.infer<typeof blockSchema>;
export type BlockKind = Block['kind'];

export type HeroBlock = z.infer<typeof heroBlockSchema>;
export type GridBlock = z.infer<typeof gridBlockSchema>;
export type CarouselBlock = z.infer<typeof carouselBlockSchema>;
export type BannerBlock = z.infer<typeof bannerBlockSchema>;
export type CopyBlock = z.infer<typeof copyBlockSchema>;
export type BundleBlock = z.infer<typeof bundleBlockSchema>;

export const generatedSpecSchema = z.object({
  tone: z.enum(TONES),
  headline: z.string(),
  subheadline: z.string().nullable(),
  blocks: z.array(blockSchema),
  rationale: z.string(),
});
export type GeneratedSpec = z.infer<typeof generatedSpecSchema>;
export type GeneratedSpecResult = z.ZodSafeParseResult<GeneratedSpec>;

const SPEC_SOURCES = ['llm', 'cache', 'fallback'] as const;
export type SpecSource = (typeof SPEC_SOURCES)[number];

const DEGRADED_REASONS = [
  'no-provider',
  'provider-error',
  'timeout',
  'invalid-generation',
  'unusable-on-serve',
  'requested',
  'not-cached',
] as const;
export type DegradedReason = (typeof DEGRADED_REASONS)[number];

export const SPEC_VERSION = '1' as const;

function isUsableLocaleTag(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > FIELD_LIMITS.localeTag ||
    !LOCALE_TAG_PATTERN.test(value)
  ) {
    return false;
  }
  try {
    return Boolean(new Intl.NumberFormat(value));
  } catch {
    return false;
  }
}

const componentSpecSchema = generatedSpecSchema.extend({
  specVersion: z.literal(SPEC_VERSION),
  slot: z.string(),
  locale: z
    .string()
    .max(FIELD_LIMITS.localeTag)
    .regex(LOCALE_TAG_PATTERN, 'expected one language tag, such as en-US')
    .exactOptional(),
  source: z.enum(SPEC_SOURCES),
  generatedAt: z.number(),
  latencyMs: z.number(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  degradedReason: z.enum(DEGRADED_REASONS).exactOptional(),
});
export type ComponentSpec = z.infer<typeof componentSpecSchema>;

export function parseComponentSpec(value: unknown): ComponentSpec {
  if (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'locale' in value &&
    !isUsableLocaleTag((value as { locale?: unknown }).locale)
  ) {
    const { locale: _ignored, ...withoutLocale } = value as Record<string, unknown>;
    return componentSpecSchema.parse(withoutLocale);
  }
  return componentSpecSchema.parse(value);
}

export function safeParseGeneratedSpec(value: unknown): GeneratedSpecResult {
  return generatedSpecSchema.safeParse(value);
}
