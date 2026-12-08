import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ProductPage from './page';

const PAGES = ['RJ-00001', 'RJ-00107'];
const SHOPPER = 'S-0001';
const SLOTS = [
  'recommendations',
  'compare-similar-items',
  'more-to-consider',
  'customers-also-viewed',
];

describe('the replay-miss rule', () => {
  it.each(PAGES.flatMap((sku) => SLOTS.map((slot) => [slot, sku] as const)))(
    'serves %s on %s from its recorded transcript, not the fallback',
    async (slot, sku) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const markup = renderToStaticMarkup(
        await ProductPage({
          params: Promise.resolve({ sku }),
          searchParams: Promise.resolve({ shopper: SHOPPER }),
        }),
      );

      const source = new RegExp(`data-rudra-slot="${slot}" data-rudra-source="([a-z]+)"`).exec(
        markup,
      )?.[1];
      const misses = warn.mock.calls.map((call) => String(call[0])).join('\n');
      warn.mockRestore();
      expect(source, `${misses}\nsee examples/demo/README.md`).toMatch(/^(llm|cache)$/);
    },
  );
});
