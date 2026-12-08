import type { Bundle, Product } from '@rudra-js/core';
import type { ProductLookup } from '@rudra-js/core/schemas';

export {
  defaultFormatBundlePrice,
  defaultFormatPrice,
  defaultHrefForSku,
  findSellableProduct,
} from '@rudra-js/core/schemas';
export type { ProductLookup };

export interface BlockRenderContext {
  readonly products: ProductLookup;
  readonly bundles: ReadonlyMap<string, Bundle>;
  readonly hrefForSku: (sku: string) => string;
  readonly formatPrice: (product: Product) => string;
  readonly formatBundlePrice: (bundle: Bundle) => string;
}
