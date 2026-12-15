import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/svelte';
import Subscriptions from './Subscriptions.svelte';
import type { PaywallSubscription } from '../../types/Paywall';

const subscription = (overrides: Partial<PaywallSubscription> = {}): PaywallSubscription => ({
  id: 'sub_1',
  sku: 'sku_1',
  poId: 'po_1',
  title: 'Premium',
  selected: true,
  price: 199,
  discountPrice: 99,
  periodText: '3 måneder',
  ...overrides
});

const renderSubscriptions = (subscriptions: PaywallSubscription[], horizontal: boolean) =>
  render(Subscriptions, {
    props: {
      t: (key: string) => key,
      horizontal,
      subscriptions,
      currency: 'NOK',
      selectProduct: () => {}
    }
  });

afterEach(cleanup);

describe('Subscriptions grid (boxes template)', () => {
  it('caps four subscriptions at two per row instead of four across', () => {
    const subs = [1, 2, 3, 4].map((i) =>
      subscription({ id: `sub_${i}`, sku: `sku_${i}`, poId: `po_${i}`, selected: i === 1 })
    );
    const { container } = renderSubscriptions(subs, true);

    const grid = container.querySelector('.grid');
    expect(grid?.className).toContain('@xl:grid-cols-2');
    // Concatenated so Tailwind's content scanner doesn't pick the class name
    // up from this file and emit the utility again
    expect(grid?.className).not.toContain('grid-cols-' + '4');
  });
});

describe.each([
  { name: 'article template', horizontal: false },
  { name: 'boxes template', horizontal: true }
])('Subscriptions ($name)', ({ horizontal }) => {
  const priceLines = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('div'))
      .map((el) => el.textContent?.replace(/\s+/g, ' ').trim())
      .filter((text): text is string => !!text && /^\d+ NOK/.test(text));

  it('renders comparePeriodText on the struck-through regular price', () => {
    const { container } = renderSubscriptions(
      [subscription({ comparePeriodText: 'måned' })],
      horizontal
    );

    expect(priceLines(container)).toEqual(
      expect.arrayContaining(['99 NOK / 3 måneder', '199 NOK / måned'])
    );
  });

  it('falls back to periodText when comparePeriodText is not set', () => {
    const { container } = renderSubscriptions([subscription()], horizontal);

    expect(priceLines(container)).toEqual(
      expect.arrayContaining(['99 NOK / 3 måneder', '199 NOK / 3 måneder'])
    );
  });

  it('keeps periodText on the regular price when there is no discount', () => {
    const { container } = renderSubscriptions(
      [subscription({ discountPrice: undefined, comparePeriodText: 'måned' })],
      horizontal
    );

    const lines = priceLines(container);
    expect(lines).toEqual(expect.arrayContaining(['199 NOK / 3 måneder']));
    expect(lines.join(' | ')).not.toContain('/ måned');
  });

  it('renders AUTOMATIC periods from the structured data instead of the typed text', () => {
    const { container } = renderSubscriptions(
      [
        subscription({
          priceMode: 'AUTOMATIC',
          discountPeriod: { period: 'month', time: 3 },
          pricePeriod: { period: 'month', time: 1 }
        })
      ],
      horizontal
    );

    expect(priceLines(container)).toEqual(
      expect.arrayContaining(['99 NOK / timeperiod_quarter', '199 NOK / timeperiod_month'])
    );
  });

  const exVatPriceLines = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('div'))
      .map((el) => el.textContent?.replace(/\s+/g, ' ').trim())
      .filter((text): text is string => !!text && /^[\d.]+ NOK/.test(text));

  const renderExVat = (subscriptions: PaywallSubscription[]) =>
    render(Subscriptions, {
      props: {
        t: (key: string) => key,
        horizontal,
        subscriptions,
        currency: 'NOK',
        exVat: true,
        selectProduct: () => {}
      }
    });

  it('shows the ex-VAT prices with the marker on the headline price', () => {
    const { container } = renderExVat([
      subscription({
        priceMode: 'AUTOMATIC',
        priceExcludingTax: 159.2,
        discountPriceExcludingTax: 79.2
      })
    ]);

    const lines = exVatPriceLines(container);
    expect(lines).toEqual(
      expect.arrayContaining(['79.20 NOK excl_vat / 3 måneder', '159.20 NOK / 3 måneder'])
    );
    expect(lines.join(' | ')).not.toMatch(/\b(99|199) NOK/);
  });

  it('marks typed MANUAL prices without converting them', () => {
    const { container } = renderExVat([subscription({ discountPrice: undefined })]);

    expect(exVatPriceLines(container)).toEqual(
      expect.arrayContaining(['199 NOK excl_vat / 3 måneder'])
    );
  });

  it('does not mark an AUTOMATIC price that has no ex-VAT figure', () => {
    const { container } = renderExVat([
      subscription({ priceMode: 'AUTOMATIC', discountPrice: undefined })
    ]);

    expect(container.textContent).not.toContain('excl_vat');
    expect(exVatPriceLines(container)).toEqual(expect.arrayContaining(['199 NOK / 3 måneder']));
  });

  it('shows the incl.-VAT pair, unmarked, when the discount has no ex-VAT figure', () => {
    const { container } = renderExVat([
      subscription({ priceMode: 'AUTOMATIC', priceExcludingTax: 159.2 })
    ]);

    expect(container.textContent).not.toContain('excl_vat');
    expect(exVatPriceLines(container)).toEqual(
      expect.arrayContaining(['99 NOK / 3 måneder', '199 NOK / 3 måneder'])
    );
  });

  it('shows no marker when the paywall is not ex VAT', () => {
    const { container } = renderSubscriptions(
      [
        subscription({
          priceMode: 'AUTOMATIC',
          priceExcludingTax: 159.2,
          discountPriceExcludingTax: 79.2
        })
      ],
      horizontal
    );

    expect(container.textContent).not.toContain('excl_vat');
    expect(priceLines(container)).toEqual(
      expect.arrayContaining(['99 NOK / 3 måneder', '199 NOK / 3 måneder'])
    );
  });

  // A trailing space in the large headline font widens the gap before the period.
  it('leaves no trailing space in the boxes headline price when not ex VAT', () => {
    const { container } = renderSubscriptions([subscription()], true);

    const headline = container.querySelector('span.text-2xl');
    expect(headline?.textContent).toMatch(/NOK$/);
  });
});
