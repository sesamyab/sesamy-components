<script lang="ts">
  import { twMerge } from 'tailwind-merge';
  import SelectionGroup from './SelectionGroup.svelte';
  import type { TranslationFunction } from '../../i18n';
  import type { PaywallSubscription } from '../../types/Paywall';
  import Column from '../Column.svelte';
  import Features from '../Features.svelte';
  import Button from '../../Button.wc.svelte';
  import Tag from '../Tag.svelte';
  import Selection from './Selection.svelte';
  import DescriptionWithReadMore from './DescriptionWithReadMore.svelte';
  import { getPeriodTexts } from '../../utils/period';

  type Props = {
    t: TranslationFunction;
    horizontal?: boolean;
    subscriptions: PaywallSubscription[];
    currency: string;
    // Show the ex-VAT prices with an "excl. VAT" marker
    exVat?: boolean;
    selectProduct: Function;
    loading?: boolean;
    onCheckout?: (subscription: PaywallSubscription) => void;
  };

  let {
    horizontal = false,
    subscriptions,
    currency,
    exVat = false,
    t,
    selectProduct,
    loading = false,
    onCheckout
  }: Props = $props();

  let loadingId = $state<string | undefined>(undefined);

  const formatAmount = (amount: number) =>
    Number.isInteger(amount) ? String(amount) : amount.toFixed(2);

  // Display only: price and discountPrice stay incl. VAT for tracking and
  // checkout. MANUAL prices carry no ex-VAT fields: they are typed ex VAT.
  // Complete when every amount on show has its ex-VAT figure.
  const hasExVatPrices = (subscription: PaywallSubscription) =>
    typeof subscription.priceExcludingTax === 'number' &&
    (typeof subscription.discountPrice !== 'number' ||
      typeof subscription.discountPriceExcludingTax === 'number');

  const shownPrices = (subscription: PaywallSubscription) =>
    exVat && hasExVatPrices(subscription)
      ? {
          price: subscription.priceExcludingTax,
          discountPrice: subscription.discountPriceExcludingTax
        }
      : { price: subscription.price, discountPrice: subscription.discountPrice };

  // An AUTOMATIC price without its ex-VAT figures is incl. VAT, so it gets no marker.
  const isMarkedExVat = (subscription: PaywallSubscription) =>
    exVat && (subscription.priceMode !== 'AUTOMATIC' || hasExVatPrices(subscription));

  const hasAnyDiscountedPrice = () =>
    subscriptions.some((subscription) => {
      const { price, discountPrice } = shownPrices(subscription);
      return typeof discountPrice === 'number' && discountPrice < (price || Infinity);
    });
</script>

<SelectionGroup
  class={twMerge(
    horizontal && '@xl:grid-cols-3',
    horizontal && subscriptions.length === 4 && '@xl:grid-cols-2',
    horizontal && subscriptions.length === 2 && '@xl:grid-cols-2',
    horizontal && subscriptions.length === 1 && 'flex'
  )}
  {horizontal}
>
  {#each subscriptions as subscription, i}
    {@const {
      id,
      title,
      description,
      features,
      selected,
      tag,
      buttonText,
      url,
      readMoreLink,
      readMoreText
    } = subscription}
    {@const { price, discountPrice } = shownPrices(subscription)}
    {@const hasPrice = typeof price === 'number'}
    {@const hasDiscountPrice = typeof discountPrice === 'number'}
    {@const markedExVat = isMarkedExVat(subscription)}
    {@const { headline: periodText, regular: regularPeriodText } = getPeriodTexts(subscription, t)}

    {#if horizontal}
      <div class="@container/box w-full">
        <Column
          class={twMerge(
            'border bg-white dark:bg-black/25 border-gray-300 rounded-lg relative h-full',
            tag && 'border-primary mt-0 border-2'
          )}
        >
          {#if tag}
            <Tag text={tag} {t} chunky />
          {/if}

          <Column class="p-4 flex-1 gap-2 w-full !justify-between shadow-md" left up>
            <Column class="@xl:p-1" left>
              <div class="text-base @xl:text-lg font-bold leading-tight">{title}</div>
              {#if hasPrice}
                <div class="mb-3">
                  <div>
                    <span class="font-bold text-2xl @xs/box:text-3xl whitespace-nowrap">
                      {formatAmount((hasDiscountPrice ? discountPrice : price) as number)}
                      {currency}
                      {#if markedExVat}
                        <span class="text-sm font-normal">{t('excl_vat')}</span>
                      {/if}
                    </span>
                    <span class="font-bold whitespace-nowrap @xs/box:text-lg">
                      {periodText && ` / ${periodText}`}
                    </span>
                  </div>
                  {#if hasAnyDiscountedPrice()}
                    <div class="h-6 @xs/box:h-7">
                      {#if hasDiscountPrice}
                        <div class="text-gray-500 line-through @xs/box:text-lg">
                          {formatAmount(price as number)}
                          {currency}
                          {#if regularPeriodText}
                            {' '}/ {regularPeriodText}
                          {/if}
                        </div>
                      {/if}
                    </div>
                  {/if}
                </div>
              {/if}

              <Column class="w-full gap-2" left>
                {#if description}
                  <DescriptionWithReadMore
                    {description}
                    {readMoreLink}
                    {readMoreText}
                    {t}
                    class="text-gray-700 dark:text-gray-300 text-sm"
                  />
                {/if}

                {#if features && features.length > 0}
                  <Features {features} class="text-gray-700 dark:text-gray-300 text-sm" />
                {/if}
              </Column>
            </Column>

            {#if url}
              <Button
                href={url}
                class="w-full mt-4 bg-[var(--s-paywall-btn-bg-color)] text-[var(--s-paywall-btn-text-color)]"
                variant="primary"
              >
                {buttonText || t('continue')}
              </Button>
            {:else}
              <Button
                loading={loadingId === id}
                disabled={loading}
                onclick={() => {
                  loadingId = id;
                  onCheckout?.(subscription);
                }}
                class="w-full mt-4 bg-[var(--s-paywall-btn-bg-color)] text-[var(--s-paywall-btn-text-color)]"
                variant="primary"
              >
                {buttonText || t('continue')}
              </Button>
            {/if}
          </Column>
        </Column>
      </div>
    {:else}
      {#if i}
        <hr class={twMerge('w-full border-primary opacity-25')} />
      {/if}
      <Selection
        {id}
        class="gap-2 @md:gap-4"
        name="purchase-option"
        checked={selected}
        onchange={() => selectProduct(subscription)}
      >
        <Column class="flex-1" left>
          <div class="text-base font-bold leading-tight">{title}</div>
          {#if description}
            <DescriptionWithReadMore {description} {readMoreLink} {readMoreText} {t} />
          {/if}
        </Column>
        <div class="column-left @md:column-right">
          {#if hasDiscountPrice}
            <div class="text-base font-bold leading-none">
              {formatAmount(discountPrice as number)}
              {currency}
              {#if markedExVat}
                <span class="text-sm font-normal">{t('excl_vat')}</span>
              {/if}
              {#if periodText}
                {' '}/ {periodText}
              {/if}
            </div>
          {/if}
          {#if hasPrice}
            <div
              class={twMerge(
                'text-base font-bold leading-none',
                hasDiscountPrice && 'line-through text-gray-400 text-sm'
              )}
            >
              {formatAmount(price as number)}
              {currency}
              {#if markedExVat && !hasDiscountPrice}
                <span class="text-sm font-normal">{t('excl_vat')}</span>
              {/if}
              {#if regularPeriodText}
                {' '}/ {regularPeriodText}
              {/if}
            </div>
          {/if}
        </div>
        {#if tag}
          <Tag text={tag} {t} />
        {/if}
      </Selection>
    {/if}
  {/each}
</SelectionGroup>
