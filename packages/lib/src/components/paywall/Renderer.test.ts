import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import type { SesamyAPI } from '@sesamy/sesamy-js';
import Renderer from './Renderer.svelte';
import { PaywallStatus, PaywallTemplate } from '../../types/Paywall';
import type { Paywall, PaywallSettings, PaywallSubscription } from '../../types/Paywall';
import type { PaywallProps } from '../../types';

const PAGE_URL = 'https://vendor.example/article';
const ARTICLE_URL = 'https://vendor.example/article';

// jsdom refuses to navigate, so swap `window.location` for a plain object: it
// pins the page URL the last fall-through level reads, and captures wherever
// the component sends the visitor. Captured once at module load, so restoring
// puts the native location back however many times a test re-stubs.
const nativeLocation = Object.getOwnPropertyDescriptor(window, 'location');

const stubLocation = () => {
  Object.defineProperty(window, 'location', {
    value: { href: PAGE_URL, assign: (href: string) => (window.location.href = href) },
    writable: true,
    configurable: true
  });
  return window.location as unknown as { href: string };
};

const restoreLocation = () => {
  if (nativeLocation) {
    Object.defineProperty(window, 'location', nativeLocation);
  }
};

type CreatedCheckout = { redirectUrl: string; redirectLabel?: string };

type FakeUser = { email?: string } | null;
type AuthOverrides = {
  isAuthenticated?: boolean;
  user?: FakeUser | Promise<FakeUser>;
  // A promise holds the token lookup open, as a slow silent refresh does.
  token?: string | null | Promise<string | null>;
  checkoutUrl?: string;
};

const fakeApi = ({
  isAuthenticated = false,
  user = null,
  token = null,
  checkoutUrl = 'https://checkout.sesamy.dev/checkout_1'
}: AuthOverrides = {}) => {
  const created: CreatedCheckout[] = [];
  let authed = isAuthenticated;
  const api = {
    log: () => {},
    isReady: () => true,
    content: {
      get: () => ({ url: ARTICLE_URL, price: 49, id: 'article-1' }),
      getLanguage: () => 'en'
    },
    entitlements: {
      hasAccess: async () => false
    },
    auth: {
      isAuthenticated: async () => authed,
      getUser: async () => user,
      getTokenSilently: async () => token,
      // Mirrors sesamy-js, which announces the logout on window before redirecting.
      logout: vi.fn(async () => {
        authed = false;
        window.dispatchEvent(new CustomEvent('sesamyJsLogout'));
      })
    },
    analytics: {
      track: () => {}
    },
    events: {
      emit: () => ({ canceled: false })
    },
    checkouts: {
      // Mirrors the real API, which echoes the redirect back on the checkout.
      create: async (payload: CreatedCheckout) => {
        created.push(payload);
        return {
          id: 'checkout_1',
          checkoutUrl,
          redirectUrl: payload.redirectUrl,
          items: [],
          availablePaymentMethods: [{ provider: 'STRIPE', methods: ['CARD'] }]
        };
      },
      update: async () => ({})
    }
  } as unknown as SesamyAPI;

  // `Base` (which every Button renders inside) waits for the global sesamy-js
  // API before it renders its slot, so the buttons only exist once it is there.
  window.sesamy = api;

  return { api, created };
};

const subscription = (overrides: Partial<PaywallSubscription> = {}): PaywallSubscription => ({
  id: 'sub_1',
  sku: 'sku_1',
  poId: 'po_1',
  title: 'Premium',
  selected: true,
  price: 199,
  ...overrides
});

type PaywallOverrides = Partial<Omit<Paywall, 'settings'>> & {
  settings?: Partial<PaywallSettings>;
};

const paywall = (overrides: PaywallOverrides = {}): Paywall => ({
  id: 'paywall_1',
  vendorId: 'demo',
  name: 'Demo paywall',
  currency: 'SEK',
  status: PaywallStatus.ACTIVE,
  headline: 'Subscribe',
  features: [],
  mainColor: '#000000',
  showLoginButton: false,
  subscriptions: [subscription()],
  footerPaymentMethods: [],
  ...overrides,
  settings: {
    useDefaultLogo: false,
    useDefaultCurrency: true,
    useDefaultColor: true,
    template: PaywallTemplate.BOXES,
    styling: { showBackground: false, dropShadow: false },
    loginFields: {},
    ...overrides.settings
  }
});

const renderPaywall = (
  paywallDoc: Paywall,
  {
    horizontal = true,
    auth,
    ...userProps
  }: { horizontal?: boolean; auth?: AuthOverrides } & PaywallProps = {}
) => {
  const host = document.createElement('sesamy-paywall');
  document.body.appendChild(host);
  const { api, created } = fakeApi(auth);

  render(Renderer, {
    props: {
      api,
      host,
      t: (key: string) => key,
      paywall: paywallDoc,
      horizontal,
      ...userProps
    }
  });

  return { api, created };
};

/** The `redirect-url` the visitor is actually sent to checkout with. */
const redirectParam = (location: { href: string }) =>
  new URL(location.href).searchParams.get('redirect-url');

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  restoreLocation();
  delete window.sesamy;
  vi.restoreAllMocks();
});

describe('the login of a signed-in reader', () => {
  // A fake, not a real JWT.
  const TOKEN = 'header.payload.signature';
  const SESAMY_CHECKOUT = 'https://checkout3.sesamy.com/checkouts/checkout_1';

  it('goes to checkout in the fragment', async () => {
    const location = stubLocation();
    renderPaywall(paywall(), {
      auth: { isAuthenticated: true, token: TOKEN, checkoutUrl: SESAMY_CHECKOUT }
    });

    await userEvent.click(await screen.findByRole('button', { name: 'continue' }));

    await waitFor(() => expect(location.href.startsWith(SESAMY_CHECKOUT)).toBe(true));
    expect(new URL(location.href).hash).toBe(`#access_token=${TOKEN}`);
  });

  it('is not sent to a checkout url outside the Sesamy checkout hosts', async () => {
    const location = stubLocation();
    renderPaywall(paywall(), {
      auth: { isAuthenticated: true, token: TOKEN, checkoutUrl: 'https://evil.example/c/1' }
    });

    await userEvent.click(await screen.findByRole('button', { name: 'continue' }));

    await waitFor(() => expect(location.href.startsWith('https://evil.example/c/1')).toBe(true));
    expect(location.href).not.toContain(TOKEN);
  });

  it('stays on the page when the reader goes back during a slow token lookup', async () => {
    const location = stubLocation();
    let resolveToken!: (token: string) => void;
    const token = new Promise<string>((resolve) => (resolveToken = resolve));
    renderPaywall(paywall({ settings: { template: PaywallTemplate.ARTICLE } }), {
      horizontal: false,
      auth: { isAuthenticated: true, token, checkoutUrl: SESAMY_CHECKOUT }
    });

    await userEvent.click(await screen.findByRole('button', { name: 'continue' }));
    await userEvent.type(await screen.findByPlaceholderText('email'), 'reader@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'pay_now' }));
    await userEvent.click(screen.getByRole('button', { name: 'go_back' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'pay_now' })).toBeNull());

    resolveToken(TOKEN);
    await token;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(location.href).toBe(PAGE_URL);
  });
});

describe('paywall redirect resolution (boxes template)', () => {
  const buyFirstBox = async () => {
    const button = await screen.findByRole('button', { name: 'continue' });
    await userEvent.click(button);
  };

  it('uses the subscription option redirect ahead of every level below it', async () => {
    const location = stubLocation();
    renderPaywall(
      paywall({
        subscriptions: [subscription({ redirectUrl: 'https://vendor.example/thanks/option' })],
        settings: { redirectUrl: 'https://vendor.example/thanks/paywall' }
      }),
      { 'redirect-url': 'https://vendor.example/thanks/element' }
    );

    await buyFirstBox();

    await waitFor(() =>
      expect(redirectParam(location)).toBe('https://vendor.example/thanks/option')
    );
  });

  it('falls through to the paywall-wide redirect when the option has none', async () => {
    const location = stubLocation();
    renderPaywall(paywall({ settings: { redirectUrl: 'https://vendor.example/thanks/paywall' } }), {
      'redirect-url': 'https://vendor.example/thanks/element'
    });

    await buyFirstBox();

    await waitFor(() =>
      expect(redirectParam(location)).toBe('https://vendor.example/thanks/paywall')
    );
  });

  it('falls through to the element attribute when the paywall has no redirect', async () => {
    const location = stubLocation();
    renderPaywall(paywall(), { 'redirect-url': 'https://vendor.example/thanks/element' });

    await buyFirstBox();

    await waitFor(() =>
      expect(redirectParam(location)).toBe('https://vendor.example/thanks/element')
    );
  });

  it('falls back to the current page for a paywall without the new fields', async () => {
    const location = stubLocation();
    renderPaywall(paywall());

    await buyFirstBox();

    await waitFor(() => expect(redirectParam(location)).toBe(PAGE_URL));
  });

  it('skips empty stored values instead of letting them win', async () => {
    const location = stubLocation();
    renderPaywall(
      paywall({
        subscriptions: [subscription({ redirectUrl: '   ' })],
        settings: { redirectUrl: '' }
      }),
      { 'redirect-url': 'https://vendor.example/thanks/element' }
    );

    await buyFirstBox();

    await waitFor(() =>
      expect(redirectParam(location)).toBe('https://vendor.example/thanks/element')
    );
  });

  it('warns and falls through when a stored value is not an absolute url', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const location = stubLocation();
    renderPaywall(
      paywall({
        subscriptions: [subscription({ redirectUrl: '/thanks' })],
        settings: { redirectUrl: 'https://vendor.example/thanks/paywall' }
      })
    );

    await buyFirstBox();

    await waitFor(() =>
      expect(redirectParam(location)).toBe('https://vendor.example/thanks/paywall')
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('/thanks'));
  });

  it('renders a URL option as a plain link out, with no checkout behind it', async () => {
    stubLocation();
    const { created } = renderPaywall(
      paywall({
        subscriptions: [
          subscription({
            url: 'https://vendor.example/external-offer',
            redirectUrl: 'https://vendor.example/thanks/option'
          })
        ],
        settings: { redirectUrl: 'https://vendor.example/thanks/paywall' }
      })
    );

    const link = await screen.findByRole('link', { name: 'continue' });
    expect(link.getAttribute('href')).toBe('https://vendor.example/external-offer');
    expect(created).toHaveLength(0);
  });
});

describe('paywall redirect resolution (article template)', () => {
  // The article template keeps the visitor on the page to fill in the pay-now
  // form, so the resolved redirect is asserted where it arrives: the checkout
  // the form later hands to `goToCheckout`.
  const buySelected = async () => {
    const button = await screen.findByRole('button', { name: 'continue' });
    await userEvent.click(button);
  };

  it('resolves paywall-wide for a single purchase, which has no per-option field', async () => {
    stubLocation();
    const { created } = renderPaywall(
      paywall({
        subscriptions: [],
        singlePurchase: { enabled: true, title: 'Single purchase' },
        settings: {
          template: PaywallTemplate.ARTICLE,
          redirectUrl: 'https://vendor.example/thanks/paywall'
        }
      }),
      { horizontal: false, 'redirect-url': 'https://vendor.example/thanks/element', price: '49' }
    );

    await buySelected();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].redirectUrl).toBe('https://vendor.example/thanks/paywall');
  });

  it('falls through to element then page for a single purchase', async () => {
    stubLocation();
    const { created } = renderPaywall(
      paywall({
        subscriptions: [],
        singlePurchase: { enabled: true, title: 'Single purchase' },
        settings: { template: PaywallTemplate.ARTICLE }
      }),
      { horizontal: false, price: '49' }
    );

    await buySelected();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].redirectUrl).toBe(PAGE_URL);
  });

  it('sends a URL option straight out, never reaching checkout', async () => {
    const location = stubLocation();
    const { created } = renderPaywall(
      paywall({
        subscriptions: [
          subscription({
            url: 'https://vendor.example/external-offer',
            redirectUrl: 'https://vendor.example/thanks/option'
          })
        ],
        settings: {
          template: PaywallTemplate.ARTICLE,
          redirectUrl: 'https://vendor.example/thanks/paywall'
        }
      }),
      { horizontal: false }
    );

    await buySelected();

    await waitFor(() => expect(location.href).toBe('https://vendor.example/external-offer'));
    expect(created).toHaveLength(0);
  });

  it('uses the redirect of the option the visitor selected', async () => {
    stubLocation();
    const { created } = renderPaywall(
      paywall({
        subscriptions: [
          subscription({
            id: 'sub_1',
            title: 'Monthly',
            selected: true,
            redirectUrl: 'https://vendor.example/thanks/monthly'
          }),
          subscription({
            id: 'sub_2',
            sku: 'sku_2',
            poId: 'po_2',
            title: 'Yearly',
            selected: false,
            redirectUrl: 'https://vendor.example/thanks/yearly'
          })
        ],
        settings: { template: PaywallTemplate.ARTICLE }
      }),
      { horizontal: false }
    );

    await userEvent.click(await screen.findByRole('radio', { name: /Yearly/ }));
    await buySelected();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].redirectUrl).toBe('https://vendor.example/thanks/yearly');
  });
});

describe('paywall redirect label', () => {
  const buyFirstBox = async () => {
    const button = await screen.findByRole('button', { name: 'continue' });
    await userEvent.click(button);
  };

  it('sends the option label ahead of the paywall-wide one and the attribute', async () => {
    stubLocation();
    const { created } = renderPaywall(
      paywall({
        subscriptions: [subscription({ redirectLabel: 'Start reading ACME Plus' })],
        settings: { redirectLabel: 'Go to ACME' }
      }),
      { 'redirect-label': 'Back to the article' }
    );

    await buyFirstBox();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].redirectLabel).toBe('Start reading ACME Plus');
  });

  it('falls through to the paywall-wide label when the option has none', async () => {
    stubLocation();
    const { created } = renderPaywall(paywall({ settings: { redirectLabel: 'Go to ACME' } }), {
      'redirect-label': 'Back to the article'
    });

    await buyFirstBox();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].redirectLabel).toBe('Go to ACME');
  });

  it('falls through to the element attribute, skipping blank stored labels', async () => {
    stubLocation();
    const { created } = renderPaywall(
      paywall({
        subscriptions: [subscription({ redirectLabel: '  ' })],
        settings: { redirectLabel: '' }
      }),
      { 'redirect-label': 'Back to the article' }
    );

    await buyFirstBox();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].redirectLabel).toBe('Back to the article');
  });

  it('sends no label for a paywall without one, so the checkout keeps "Go to {vendor}"', async () => {
    stubLocation();
    const { created } = renderPaywall(paywall());

    await buyFirstBox();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].redirectLabel).toBeUndefined();
  });

  it('resolves paywall-wide for a single purchase, which has no per-option field', async () => {
    stubLocation();
    const { created } = renderPaywall(
      paywall({
        subscriptions: [],
        singlePurchase: { enabled: true, title: 'Single purchase' },
        settings: { template: PaywallTemplate.ARTICLE, redirectLabel: 'Go to ACME' }
      }),
      { horizontal: false, price: '49' }
    );

    await userEvent.click(await screen.findByRole('button', { name: 'continue' }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].redirectLabel).toBe('Go to ACME');
  });
});

describe('headline slot', () => {
  // The `<slot>` is rendered as a plain element under jsdom (no shadow tree),
  // so it and its fallback text stay queryable.
  const findHeadlineSlot = () =>
    waitFor(() => {
      const slot = document.querySelector('slot[name="headline"]');
      if (!slot) throw new Error('headline slot has not rendered yet');
      return slot;
    });

  it('renders the stored headline as the slot fallback in the article template', async () => {
    renderPaywall(
      paywall({ headline: 'Stored headline', settings: { template: PaywallTemplate.ARTICLE } }),
      { horizontal: false }
    );

    expect((await findHeadlineSlot()).textContent?.trim()).toBe('Stored headline');
  });

  it('renders the stored headline as the slot fallback in the boxes template', async () => {
    renderPaywall(paywall({ headline: 'Stored headline' }));

    expect((await findHeadlineSlot()).textContent?.trim()).toBe('Stored headline');
  });
});

describe('login button text slot (article template)', () => {
  // The nested `sesamy-login` is a custom element that is never upgraded in
  // jsdom, so the forwarded `<slot>` and its fallback stay queryable as plain
  // elements rather than being flattened into a shadow tree.
  const findForwardedSlot = () =>
    waitFor(() => {
      const slot = document.querySelector('sesamy-login slot[name="login-button-text"]');
      if (!slot) throw new Error('forwarded slot has not rendered yet');
      return slot;
    });

  const renderLoginButton = () =>
    renderPaywall(
      paywall({ showLoginButton: true, settings: { template: PaywallTemplate.ARTICLE } }),
      {
        horizontal: false
      }
    );

  it('chains the paywall slot into the nested login `button-text` slot', async () => {
    renderLoginButton();

    expect((await findForwardedSlot()).getAttribute('slot')).toBe('button-text');
  });

  it('renders both translated words, separated, when the slot is unfilled', async () => {
    renderLoginButton();

    // Collapsed the way HTML collapses whitespace when it paints the fallback,
    // so a missing separator would show up here as one run-together word.
    const fallback = (await findForwardedSlot()).textContent?.replace(/\s+/g, ' ').trim();

    expect(fallback).toBe('already_subscribing login');
  });
});

describe('login row auth states (article template)', () => {
  const loginSlotSelector = 'sesamy-login slot[name="login-button-text"]';

  const findLoginSlot = () =>
    waitFor(() => {
      const slot = document.querySelector(loginSlotSelector);
      if (!slot) throw new Error('login slot has not rendered yet');
      return slot;
    });

  const findHeadline = () =>
    waitFor(() => {
      const slot = document.querySelector('slot[name="headline"]');
      if (!slot) throw new Error('headline slot has not rendered yet');
      return slot;
    });

  const renderRow = (auth: AuthOverrides, showLoginButton = true) =>
    renderPaywall(paywall({ showLoginButton, settings: { template: PaywallTemplate.ARTICLE } }), {
      horizontal: false,
      auth
    });

  it('shows the login row and no logout button to a logged-out reader', async () => {
    renderRow({ isAuthenticated: false });

    await findLoginSlot();
    expect(screen.queryByRole('button', { name: 'logout' })).toBeNull();
  });

  it('shows the account and a logout button to a logged-in reader without access', async () => {
    renderRow({ isAuthenticated: true, user: { email: 'reader@example.com' } });

    await screen.findByText(/logged_in_as reader@example\.com/);
    await screen.findByRole('button', { name: 'logout' });
    expect(document.querySelector(loginSlotSelector)).toBeNull();
  });

  it('shows neither row when the login button is turned off', async () => {
    renderRow({ isAuthenticated: true, user: { email: 'reader@example.com' } }, false);

    await findHeadline();
    // Lets the user lookup settle so a late logged-in row would show up here.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector(loginSlotSelector)).toBeNull();
    expect(screen.queryByRole('button', { name: 'logout' })).toBeNull();
  });

  it('switches back to the login row after logging out, without a reload', async () => {
    const { api } = renderRow({ isAuthenticated: true, user: { email: 'reader@example.com' } });

    await userEvent.click(await screen.findByRole('button', { name: 'logout' }));

    expect(api.auth.logout).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(document.querySelector(loginSlotSelector)).not.toBeNull();
      expect(screen.queryByRole('button', { name: 'logout' })).toBeNull();
    });
  });

  it('shows the logout button alone when the user lookup returns nothing', async () => {
    renderRow({ isAuthenticated: true, user: null });

    await screen.findByRole('button', { name: 'logout' });
    expect(screen.queryByText(/logged_in_as/)).toBeNull();
  });

  it('keeps the login row when a logout arrives while the user lookup is still running', async () => {
    let resolveUser: (user: FakeUser) => void = () => {};
    const pendingUser = new Promise<FakeUser>((resolve) => (resolveUser = resolve));
    renderRow({ isAuthenticated: true, user: pendingUser });

    await findHeadline();
    window.dispatchEvent(new CustomEvent('sesamyJsLogout'));
    resolveUser({ email: 'reader@example.com' });
    // Lets the stale lookup settle before asserting, so it has had its chance to misfire.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.querySelector(loginSlotSelector)).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'logout' })).toBeNull();
  });

  it('exposes the logout label through the `logout-button-text` slot', async () => {
    renderRow({ isAuthenticated: true, user: { email: 'reader@example.com' } });

    const button = await screen.findByRole('button', { name: 'logout' });
    const slot = button.querySelector('slot[name="logout-button-text"]');
    expect(slot?.textContent?.trim()).toBe('logout');
  });
});

describe('checkout attribution', () => {
  const buyFirstBox = async () => {
    const button = await screen.findByRole('button', { name: 'continue' });
    await userEvent.click(button);
  };

  const sentAttribution = (created: CreatedCheckout[]) =>
    (created[0] as unknown as { attribution: Record<string, unknown> }).attribution;

  it('leaves out utm keys whose attributes are not set, so stored UTMs are kept', async () => {
    stubLocation();
    const { created } = renderPaywall(paywall());

    await buyFirstBox();

    await waitFor(() => expect(created).toHaveLength(1));
    const attribution = sentAttribution(created);
    expect(attribution).toEqual({
      itemSrc: ARTICLE_URL,
      source: 'PAYWALL',
      sourceId: 'paywall_1'
    });
    for (const key of ['utmSource', 'utmMedium', 'utmCampaign', 'utmTerm', 'utmContent']) {
      expect(attribution).not.toHaveProperty(key);
    }
  });

  it('sends the strategy decision that picked the paywall', async () => {
    stubLocation();
    const { created } = renderPaywall(
      paywall({ decisionId: 'decision_1', strategyId: 'st_strategy_1' })
    );

    await buyFirstBox();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(sentAttribution(created)).toEqual({
      itemSrc: ARTICLE_URL,
      source: 'PAYWALL',
      sourceId: 'paywall_1',
      decisionId: 'decision_1',
      strategyId: 'st_strategy_1'
    });
  });

  it('sends only the utm attributes that are set', async () => {
    stubLocation();
    const { created } = renderPaywall(paywall(), {
      'utm-source': 'paywall-source',
      'utm-campaign': 'spring-sale',
      'utm-medium': ''
    });

    await buyFirstBox();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(sentAttribution(created)).toEqual({
      utmSource: 'paywall-source',
      utmCampaign: 'spring-sale',
      itemSrc: ARTICLE_URL,
      source: 'PAYWALL',
      sourceId: 'paywall_1'
    });
  });

  it('sends the utm tags set on the paywall in the portal', async () => {
    stubLocation();
    const { created } = renderPaywall(
      paywall({
        settings: { attribution: { utmSource: 'portal-source', utmTerm: ' ', utmContent: 'box' } }
      })
    );

    await buyFirstBox();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(sentAttribution(created)).toEqual({
      utmSource: 'portal-source',
      utmContent: 'box',
      itemSrc: ARTICLE_URL,
      source: 'PAYWALL',
      sourceId: 'paywall_1'
    });
  });

  it('lets a utm attribute win over the portal setting, field by field', async () => {
    stubLocation();
    const { created } = renderPaywall(
      paywall({
        settings: { attribution: { utmSource: 'portal-source', utmMedium: 'portal-medium' } }
      }),
      { 'utm-source': 'attribute-source', 'utm-medium': ' ' }
    );

    await buyFirstBox();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(sentAttribution(created)).toEqual({
      utmSource: 'attribute-source',
      utmMedium: 'portal-medium',
      itemSrc: ARTICLE_URL,
      source: 'PAYWALL',
      sourceId: 'paywall_1'
    });
  });
});
