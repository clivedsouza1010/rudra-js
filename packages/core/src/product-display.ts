import type { Bundle, Product } from './tracking-input.js';

export function defaultHrefForSku(sku: string): string {
  return `/product/${encodeURIComponent(sku)}`;
}

export interface ProductLookup {
  get(sku: string): Product | undefined;
  has(sku: string): boolean;
}

export function findSellableProduct(products: ProductLookup, sku: string): Product | undefined {
  const product = products.get(sku);
  return product?.isInStock === false ? undefined : product;
}

function formatMoney(price: number, currency: string, locale?: string): string {
  let formatter: Intl.NumberFormat;
  try {
    formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
  } catch {
    return `${currency} ${price}`;
  }
  return formatter.format(price);
}

export function defaultFormatPrice(product: Product, locale?: string): string {
  if (!Number.isFinite(product.price)) {
    throw new TypeError(
      `price for SKU ${product.sku} is ${String(product.price)}, not a finite number. ` +
        'Catalog objects must satisfy productSchema from @rudra-js/core',
    );
  }
  return formatMoney(product.price, product.currency, locale);
}

export function defaultFormatBundlePrice(bundle: Bundle, locale?: string): string {
  if (!Number.isFinite(bundle.price)) {
    throw new TypeError(
      `price for bundle ${bundle.id} is ${String(bundle.price)}, not a finite number. ` +
        'Bundle objects must satisfy bundleSchema from @rudra-js/core',
    );
  }
  return formatMoney(bundle.price, bundle.currency, locale);
}
