import type { Block, Bundle, ComponentSpec, Product } from '@rudra-js/core';
import { FIELD_LIMITS } from '@rudra-js/core/schemas';
import {
  defaultFormatBundlePrice,
  defaultFormatPrice,
  defaultHrefForSku,
  findSellableProduct,
  type BlockRenderContext,
  type ProductLookup,
} from './render-context.js';
import { defaultRegistry, type BlockRegistry } from './registry.js';

const SPEC_LOCALE_PATTERN = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;

function usableSpecLocale(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    value.length > FIELD_LIMITS.localeTag ||
    !SPEC_LOCALE_PATTERN.test(value)
  ) {
    return undefined;
  }
  try {
    return new Intl.NumberFormat(value).resolvedOptions().locale ? value : undefined;
  } catch {
    return undefined;
  }
}

export interface RudraComponentProps {
  spec: ComponentSpec;
  products: ProductCatalog;
  bundles?: readonly Bundle[];
  registry?: BlockRegistry;
  hrefForSku?: (sku: string) => string;
  hrefForBundle?: (bundle: Bundle) => string | undefined;
  formatPrice?: (product: Product) => string;
  formatBundlePrice?: (bundle: Bundle) => string;
  locale?: string;
  hasDiagnostics?: boolean;
  className?: string;
}

export type ProductCatalog = readonly Product[] | ProductLookup;

function isKeyedBySku(catalog: ProductCatalog): catalog is ProductLookup {
  const candidate = catalog as { get?: unknown; has?: unknown };
  return typeof candidate.get === 'function' && typeof candidate.has === 'function';
}

function toProductLookup(catalog: ProductCatalog): ProductLookup {
  if (isKeyedBySku(catalog)) return catalog;
  if (typeof (catalog as { map?: unknown }).map !== 'function') {
    throw new TypeError(
      'the `products` prop must be a list of products, or keyed by SKU with `get` and `has` — ' +
        `received ${Object.prototype.toString.call(catalog)}`,
    );
  }
  return new Map(catalog.map((product) => [product.sku, product]));
}

function hasContent(block: Block, context: BlockRenderContext): boolean {
  const isSellable = (sku: string) => findSellableProduct(context.products, sku) !== undefined;

  switch (block.kind) {
    case 'grid':
    case 'carousel':
      return block.items.some((reference) => isSellable(reference.sku));
    case 'hero':
      return (
        block.headline.length > 0 ||
        (block.body !== null && block.body.length > 0) ||
        (block.sku !== null && isSellable(block.sku))
      );
    case 'banner':
    case 'copy':
      return true;
    case 'bundle': {
      if (block.bundleId === null) return false;
      const bundle = context.bundles.get(block.bundleId);
      return bundle !== undefined && bundle.skus.every((sku) => isSellable(sku));
    }
    default:
      block satisfies never;
      return false;
  }
}

function renderBlock(
  block: Block,
  context: BlockRenderContext,
  registry: BlockRegistry,
  index: number,
) {
  switch (block.kind) {
    case 'hero':
      return <registry.hero key={index} block={block} context={context} />;
    case 'grid':
      return <registry.grid key={index} block={block} context={context} />;
    case 'carousel':
      return <registry.carousel key={index} block={block} context={context} />;
    case 'banner':
      return <registry.banner key={index} block={block} context={context} />;
    case 'copy':
      return <registry.copy key={index} block={block} context={context} />;
    case 'bundle':
      return <registry.bundle key={index} block={block} context={context} />;
    default:
      block satisfies never;
      return null;
  }
}

export function RudraComponent({
  spec,
  products,
  bundles,
  registry = defaultRegistry,
  hrefForSku = defaultHrefForSku,
  hrefForBundle,
  formatPrice,
  formatBundlePrice,
  locale,
  hasDiagnostics = false,
  className,
}: RudraComponentProps) {
  const lookup = toProductLookup(products);
  const effectiveLocale = locale ?? usableSpecLocale(spec.locale);
  const context: BlockRenderContext = {
    products: {
      get: (sku) => findSellableProduct(lookup, sku),
      has: (sku) => findSellableProduct(lookup, sku) !== undefined,
    },
    bundles: new Map((bundles ?? []).map((bundle) => [bundle.id, bundle])),
    hrefForSku,
    ...(hrefForBundle !== undefined ? { hrefForBundle } : {}),
    formatPrice: formatPrice ?? ((product) => defaultFormatPrice(product, effectiveLocale)),
    formatBundlePrice:
      formatBundlePrice ?? ((bundle) => defaultFormatBundlePrice(bundle, effectiveLocale)),
  };

  const visible = spec.blocks.filter((block) => hasContent(block, context));
  if (visible.length === 0) return null;

  const diagnosticAttributes = hasDiagnostics
    ? {
        'data-rudra-provider': spec.provider ?? 'none',
        'data-rudra-model': spec.model ?? 'none',
        'data-rudra-latency-ms': String(spec.latencyMs),
        'data-rudra-degraded': spec.degradedReason,
      }
    : undefined;

  return (
    <section
      className={className ? `rudra ${className}` : 'rudra'}
      data-rudra-slot={spec.slot}
      data-rudra-source={spec.source}
      data-rudra-tone={spec.tone}
      {...diagnosticAttributes}
    >
      <header className="rudra__header">
        <h2 className="rudra__headline">{spec.headline}</h2>
        {spec.subheadline ? <p className="rudra__subheadline">{spec.subheadline}</p> : null}
      </header>

      {visible.map((block, index) => renderBlock(block, context, registry, index))}

      {hasDiagnostics ? <p className="rudra__rationale">{spec.rationale}</p> : null}
    </section>
  );
}
