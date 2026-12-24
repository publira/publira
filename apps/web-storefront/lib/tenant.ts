import { isExpectedNullableRpcError } from "@publira/api-client/errors";
import type { TenantInvoiceDetails } from "@publira/api-client/public/tenant";
import {
  AgeVerification,
  CommentMode,
  TenantBrandMarkKind as TenantBrandMarkKindMessage,
} from "@publira/api-client/public/types";
import type {
  TenantBrandMark as TenantBrandMarkMessage,
  TenantImageVariant as TenantImageVariantMessage,
} from "@publira/api-client/public/types";
import { parseLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { DEFAULT_TIME_ZONE } from "@publira/utils";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { tenantOrigin } from "@publira/utils/tenant-origin";
import {
  resolveTenantThemeColors,
  resolveTenantThemePalette,
} from "@publira/utils/theme-css-variables";
import type {
  TenantTheme,
  TenantThemeColors,
} from "@publira/utils/theme-css-variables";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, buildClientAddressHeaders } from "./api-client";
import { toTenantAppPayments, toTenantSales } from "./app-payments";
import type { TenantAppPayments, TenantSales } from "./app-payments";
import { getMessagesFor } from "./messages";
import { publishedPageHrefFromSlug } from "./pages";
import { toPaymentProviderOptions } from "./payment-providers";
import type { PaymentProviderOption } from "./payment-providers";
import type { SignInProvider } from "./sign-in-provider";
import { toSupportedLocales } from "./supported-locales";
import { tenantSiteCacheTag } from "./tenant-resolution";

/** An ISO 4217 code as the API spells it. */
const currencyPattern = /^[A-Z]{3}$/u;

/**
 * The currency code the API answered with, or a throw when it is not one.
 * `GetTenant` documents `currency` as never empty, so a value that fails here
 * is a response this build cannot price anything with.
 */
const requireCurrency = (value: string): string => {
  if (!currencyPattern.test(value)) {
    throw new Error(`tenant currency is not an ISO 4217 code: ${value}`);
  }

  return value;
};

/**
 * The locale code the API answered with, or a throw when this build has no
 * catalog for it. `GetTenant` documents `default_locale` as never empty and
 * resolves it against the platform default first, so a value that fails here
 * is a deployment serving a locale its catalogs do not cover.
 */
const requireSupportedLocale = (value: string): Locale => {
  const locale = parseLocale(value);

  if (locale === undefined) {
    throw new Error(`tenant default locale is not supported: ${value}`);
  }

  return locale;
};

/**
 * How this tenant publishes reader comments, in the site's own words rather
 * than the generated enum's. `disabled` is what a tenant that never chose
 * gets, and it is the answer an episode page reads as "no comment section".
 */
export type TenantCommentMode = "approval_required" | "disabled" | "immediate";

/**
 * The generated enum, mapped onto the three modes the site branches on.
 *
 * `COMMENT_MODE_UNSPECIFIED` only reaches a client whose response predates the
 * field — `GetTenant` fails rather than answering with it — and the site reads
 * it the way it reads a tenant that has chosen nothing: commenting is off.
 */
const toTenantCommentMode = (
  mode: CommentMode | undefined
): TenantCommentMode => {
  switch (mode) {
    case CommentMode.IMMEDIATE: {
      return "immediate";
    }

    case CommentMode.APPROVAL_REQUIRED: {
      return "approval_required";
    }

    default: {
      return "disabled";
    }
  }
};

/**
 * Which of this tenant's ratings a reader has to prove an age for. `none` is
 * what a tenant that has chosen nothing gets, and it leaves every rated series
 * to the browser's own confirmation.
 */
export type TenantAgeVerification = "none" | "r15_and_r18" | "r18";

/**
 * The generated enum, mapped onto the three rules the site branches on.
 * Unspecified reads as `none`, which decides only whether a form **asks** for
 * a birth date — the server reads the stored rule when it hands over a body.
 */
const toTenantAgeVerification = (
  ageVerification: AgeVerification | undefined
): TenantAgeVerification => {
  switch (ageVerification) {
    case AgeVerification.R18: {
      return "r18";
    }

    case AgeVerification.R15_AND_R18: {
      return "r15_and_r18";
    }

    default: {
      return "none";
    }
  }
};

/**
 * A stored tenant branding image, carried the way the eye-catch variants are
 * (`catalog.ts`). Absent while the tenant has not uploaded one.
 */
export interface TenantImageVariant {
  label: string;
  variantType: string;
  url: string;
  contentType: string;
  width: number;
  height: number;
  fileSizeBytes: bigint;
}

/**
 * Which third-party mark the tenant uploaded, in the site's own words. The
 * kind is also where the site draws it: the share menu's X and LINE rows, the
 * links to the tenant's app in each store, and the social sign-in buttons.
 */
export type TenantBrandMarkKind =
  | "app_store_badge"
  | "apple_sign_in"
  | "google_play_badge"
  | "google_sign_in"
  | "line_share"
  | "x_share";

/**
 * The marks the tenant uploaded, by kind. A kind it uploaded nothing for is
 * absent, and the site shows that control's text alone.
 */
export type TenantBrandMarks = Partial<
  Record<TenantBrandMarkKind, TenantImageVariant[]>
>;

/**
 * A published page the tenant names as its terms of service or privacy policy.
 * `versionId` is the published version, which a sign-up sends back as the text
 * the reader agreed to.
 */
export interface TenantLegalPage {
  href: string;
  title: string;
  versionId: string;
}

/** Each role is absent where the tenant names no published page for it. */
export interface TenantLegalPages {
  privacyPage?: TenantLegalPage;
  termsPage?: TenantLegalPage;
}

/**
 * What the tenant states about the tax its prices include: the rate a price
 * offered now includes, and the name and registration number under the
 * qualified invoice system that a taxed purchase was charged under.
 */
export interface TenantInvoice {
  /**
   * The name the tenant issues invoices under. Absent where it entered none.
   */
  legalName?: string;
  /** The tenant's registration number. Absent where it entered none. */
  registrationNumber?: string;
  /**
   * The rate every price offered now includes, in basis points. `null` where
   * the tenant states no rate, and no price is then said to include tax.
   */
  taxRateBps: number | null;
}

export interface TenantSiteInfo {
  /** Whether the public API verified that Checkout can be offered safely. */
  acceptsPayments: boolean;
  /**
   * Whether the tenant holds a promotion code a reader could enter now or
   * later, which is when a checkout offers the code field.
   */
  acceptsPromotionCodes: boolean;
  /** Which ratings this tenant makes a reader prove an age for. */
  ageVerification: TenantAgeVerification;
  /** Where the tenant's app can sell an episode right now. */
  appPayments: TenantAppPayments;
  /**
   * The Services ID the site signs a reader in with Apple through. Absent
   * where the tenant does not offer Apple on the site.
   */
  appleServicesId?: string;
  /**
   * The store listings of the tenant's app, where the site sends a reader to
   * buy an episode in the app. Absent where the app is not listed in that store.
   */
  appStoreUrl?: string;
  /** The third-party marks the tenant uploaded; absent while it has none. */
  brandMarks?: TenantBrandMarks;
  /** Whether episode pages offer a comment section, and how a post reaches it. */
  commentMode: TenantCommentMode;
  /** Whether a reader linked to an Author is shown that Author's pages. */
  creatorPagesEnabled: boolean;
  /**
   * ISO 4217 code of the currency the tenant sells in. Every price the site
   * shows is an integer in its minor unit.
   */
  currency: string;
  /** UI locale a reader gets when the URL does not name one. */
  defaultLocale: Locale;
  domain: string;
  googlePlayUrl?: string;
  /**
   * The web client ID the site signs a reader in with Google through. Absent
   * where the tenant does not offer Google.
   */
  googleWebClientId?: string;
  /** The public site's `rel="icon"`; no icon is declared without it. */
  iconImageUpdatedAt?: string;
  iconImageVariants?: TenantImageVariant[];
  /** The tax the tenant's prices include, and who its invoices name. */
  invoice: TenantInvoice;
  /**
   * The public header brand mark. Absent while the tenant has not
   * uploaded a logo.
   */
  logoImageUpdatedAt?: string;
  logoImageVariants?: TenantImageVariant[];
  /**
   * The application (client) ID the site signs a reader in with Microsoft
   * through. Absent where the tenant does not offer Microsoft.
   */
  microsoftClientId?: string;
  name: string;
  /**
   * The web payment providers a reader can pay through, in the order the
   * tenant added them. Empty while the site takes no payments, and from a
   * server of the previous release, which lists none.
   */
  paymentProviders: PaymentProviderOption[];
  publicId: string;
  /**
   * The image beside the sign-in and sign-up forms. Absent while the tenant
   * has not uploaded one.
   */
  signInImageVariants?: TenantImageVariant[];
  /**
   * The tenant's own words for a visitor while sign-up is closed. Absent while
   * it is open, and where the tenant wrote none and the site shows its own.
   */
  signUpClosedMessage?: string;
  signUpOpen: boolean;
  /**
   * UI locales the site offers its readers, in registry order and always
   * holding {@link defaultLocale}.
   */
  supportedLocales: Locale[];
  /** IANA zone every tenant-facing wall clock on the public site is rendered in. */
  timeZone: string;
  /**
   * The VAPID key a browser subscribes with. Absent while the platform has
   * not configured Web Push, which is what the settings screen reads as "this
   * site cannot offer browser notifications".
   */
  webPushVapidPublicKey?: string;
}

/**
 * Proto scalars arrive as `""` rather than absent, so an optional field has to
 * be narrowed before it lands on {@link TenantSiteInfo}. `trimmed` keeps an
 * empty string as an empty string; `nonEmpty` drops it, for the fields whose
 * consumers distinguish "unset" from "set to nothing".
 */
const trimmed = (value?: string): string | undefined => value?.trim();

const nonEmpty = (value?: string): string | undefined =>
  value?.trim() || undefined;

/**
 * The invoice details as `GetTenant` answers them. A response that predates
 * the field states no rate, which is what the tenant stated before it.
 */
const toTenantInvoice = (
  invoice:
    | Pick<
        TenantInvoiceDetails,
        "legalName" | "registrationNumber" | "taxRateBps"
      >
    | undefined
): TenantInvoice => ({
  legalName: nonEmpty(invoice?.legalName),
  registrationNumber: nonEmpty(invoice?.registrationNumber),
  taxRateBps: invoice?.taxRateBps ?? null,
});

type RawTenantImageVariant = Pick<
  TenantImageVariantMessage,
  | "contentType"
  | "fileSizeBytes"
  | "height"
  | "label"
  | "url"
  | "variantType"
  | "width"
>;

/**
 * A page as `TenantLegalPage` reports it, or `undefined` where the API names
 * none for the role. The public API reports a page this way both for the
 * tenant's nomination and for what a signed-in reader still owes.
 */
export const toTenantLegalPage = (
  page: { slug?: string; title?: string; versionId?: string } | undefined
): TenantLegalPage | undefined => {
  const slug = nonEmpty(page?.slug);
  const title = nonEmpty(page?.title);
  const versionId = nonEmpty(page?.versionId);

  if (!slug || !title || !versionId) {
    return undefined;
  }

  return { href: publishedPageHrefFromSlug(slug), title, versionId };
};

const toTenantImageVariants = (
  variants: RawTenantImageVariant[] | undefined
): TenantImageVariant[] | undefined => {
  const mapped = (variants ?? []).flatMap((variant) => {
    const mappedVariant = {
      contentType: variant.contentType ?? "",
      fileSizeBytes: variant.fileSizeBytes ?? 0n,
      height: variant.height ?? 0,
      label: variant.label ?? "",
      url: variant.url ?? "",
      variantType: variant.variantType ?? "",
      width: variant.width ?? 0,
    };

    return mappedVariant.label.length > 0 && mappedVariant.url.length > 0
      ? [mappedVariant]
      : [];
  });

  return mapped.length > 0 ? mapped : undefined;
};

const brandMarkKinds: Partial<
  Record<TenantBrandMarkKindMessage, TenantBrandMarkKind>
> = {
  [TenantBrandMarkKindMessage.APP_STORE_BADGE]: "app_store_badge",
  [TenantBrandMarkKindMessage.APPLE_SIGN_IN]: "apple_sign_in",
  [TenantBrandMarkKindMessage.GOOGLE_PLAY_BADGE]: "google_play_badge",
  [TenantBrandMarkKindMessage.GOOGLE_SIGN_IN]: "google_sign_in",
  [TenantBrandMarkKindMessage.LINE_SHARE]: "line_share",
  [TenantBrandMarkKindMessage.X_SHARE]: "x_share",
};

/**
 * A kind this build has no name for — one a newer server added — is dropped
 * rather than drawn somewhere it was never meant to go.
 */
const toTenantBrandMarks = (
  marks: Pick<TenantBrandMarkMessage, "imageVariants" | "kind">[] | undefined
): TenantBrandMarks | undefined => {
  const entries = (marks ?? []).flatMap((mark) => {
    const kind = brandMarkKinds[mark.kind];
    const variants = toTenantImageVariants(mark.imageVariants);

    return kind && variants ? [[kind, variants] as const] : [];
  });

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};

/**
 * Whether a checkout offers the promotion code field. A tenant that could not
 * be read offers none, as it takes no payment.
 */
export const tenantAcceptsPromotionCodes = (
  tenant: Pick<TenantSiteInfo, "acceptsPromotionCodes"> | null
): boolean => tenant?.acceptsPromotionCodes ?? false;

/**
 * `null` when the tenant does not exist, is not readable, or could not be
 * fetched at all.
 *
 * Site chrome is the only thing this feeds — the header brand, the footer, the
 * `<title>` template — and every one of those is resolved before a static shell
 * exists, in a layout or in `generateMetadata`. A throw there takes the whole
 * route down with a bare 500 that no boundary can reach, so an
 * unavailable API degrades the chrome to its defaults instead. The failed entry
 * is dropped, so the header stops standing in for the tenant's name as soon as
 * the API answers again.
 *
 * Callers cannot tell "no tenant" from "could not ask" — deliberately: both
 * render the same defaults, and the distinction has no reader-facing meaning.
 */
export const getTenantSiteInfo = async (
  tenantId: string
): Promise<TenantSiteInfo | null> => {
  "use cache";
  cacheLife({ stale: 30 });

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId) {
    return null;
  }

  cacheTag(tenantSiteCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.tenant.getTenant({
      tenant: { tenantId: normalizedTenantId },
    });

    // Display / short code for UI — not used for internal routing.
    const publicId = trimmed(response.tenantPublicId) ?? "";

    if (!publicId) {
      return null;
    }

    const name = trimmed(response.tenantName) ?? "";
    // The server resolves the tenant value against the platform default
    // before answering (`locale.Resolve`), so a code that fails to parse here
    // is one this build does not serve. Rendering the site in some other
    // language would hide that mismatch behind pages nobody asked for.
    const defaultLocale = requireSupportedLocale(response.defaultLocale);

    return {
      defaultLocale,
      name,
      publicId,
      acceptsPayments: response.acceptsPayments === true,
      acceptsPromotionCodes: response.acceptsPromotionCodes === true,
      ageVerification: toTenantAgeVerification(response.ageVerification),
      appPayments: toTenantAppPayments(response),
      appStoreUrl: nonEmpty(response.appStoreUrl),
      appleServicesId: nonEmpty(response.appleSignIn?.servicesId),
      brandMarks: toTenantBrandMarks(response.brandMarks),
      commentMode: toTenantCommentMode(response.commentMode),
      creatorPagesEnabled: response.creatorPagesEnabled,
      currency: requireCurrency(response.currency),
      domain: trimmed(response.tenantDomain) ?? "",
      googlePlayUrl: nonEmpty(response.googlePlayUrl),
      googleWebClientId: nonEmpty(response.googleSignIn?.webClientId),
      iconImageUpdatedAt: nonEmpty(response.theme?.iconImageUpdatedAt),
      iconImageVariants: toTenantImageVariants(
        response.theme?.iconImageVariants
      ),
      invoice: toTenantInvoice(response.invoice),
      logoImageUpdatedAt: nonEmpty(response.theme?.logoImageUpdatedAt),
      logoImageVariants: toTenantImageVariants(
        response.theme?.logoImageVariants
      ),
      microsoftClientId: nonEmpty(response.microsoftSignIn?.clientId),
      paymentProviders: toPaymentProviderOptions(
        response.paymentProviders ?? []
      ),
      signInImageVariants: toTenantImageVariants(
        response.theme?.signInImageVariants
      ),
      signUpClosedMessage: nonEmpty(response.signUpClosedMessage),
      signUpOpen: response.signUpOpen,
      supportedLocales: toSupportedLocales(
        response.supportedLocales ?? [],
        defaultLocale
      ),
      // The server resolves the zone before answering (`tenanttz.Resolve`), so
      // the fallback only covers a response shape that predates the field.
      timeZone: nonEmpty(response.timezone) ?? DEFAULT_TIME_ZONE,
      webPushVapidPublicKey: nonEmpty(response.webPushVapidPublicKey),
    };
  } catch (error) {
    if (!isExpectedNullableRpcError(error)) {
      // Not "no such tenant" but "we could not ask". Same `null` for the reader,
      // and the entry is dropped so the chrome recovers on the next request.
      console.warn("[web-storefront] getTenantSiteInfo failed", error);
      dropFailedCacheEntry();
    }

    return null;
  }
};

/**
 * The lines of copy the tenant writes about its site, all three from one
 * language's copy. A line that copy leaves empty is absent, rather than read
 * from another language.
 */
export interface TenantSiteCopy {
  /** The footer's copyright line. */
  copyrightText?: string;
  /** The site's `<meta name="description">`, social cards, and footer note. */
  siteDescription?: string;
  /** The line under the site's name on the auth screens. */
  siteTagline?: string;
}

/**
 * The tenant's site copy for `locale`: the copy written for that language, else
 * the tenant default's, else the oldest written — the server picks the
 * language, the way it does for a page.
 *
 * It is a read of its own rather than part of {@link getTenantSiteInfo}, whose
 * entry is shared by every language, so that only the copy pays for a cache
 * entry per locale. It carries `tenant:<id>:site`, which the admin API
 * revalidates when the copy is saved in any language.
 *
 * An unavailable read degrades to no copy, the way the site chrome it feeds
 * degrades to its defaults.
 */
export const getTenantSiteCopy = async (
  tenantId: string,
  locale: Locale
): Promise<TenantSiteCopy> => {
  "use cache";
  cacheLife({ stale: 30 });

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId) {
    return {};
  }

  cacheTag(tenantSiteCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.tenant.getTenant({
      locale,
      tenant: { tenantId: normalizedTenantId },
    });

    if (!trimmed(response.tenantPublicId)) {
      return {};
    }

    return {
      copyrightText: nonEmpty(response.copyrightText),
      siteDescription: nonEmpty(response.siteDescription),
      siteTagline: nonEmpty(response.siteTagline),
    };
  } catch (error) {
    if (!isExpectedNullableRpcError(error)) {
      console.warn("[web-storefront] getTenantSiteCopy failed", error);
      dropFailedCacheEntry();
    }

    return {};
  }
};

/**
 * The palettes `GET /theme.css` writes. `dark` is absent while the tenant has
 * saved no dark palette, and the site then offers no choice of theme.
 */
export interface TenantThemePalettes {
  dark?: TenantThemeColors;
  light: TenantTheme;
}

/**
 * The dynamic `/theme.css` Route Handler consumes this tag through
 * `getTenantTheme()`. Keep it distinct from site chrome, so a theme save has
 * an explicit, auditable invalidation target.
 */
export const tenantThemeCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:theme`;

/**
 * Reads only the colors used by `GET /theme.css`. It has its own cache entry
 * and tag, rather than sharing site chrome's entry, so an admin theme save can
 * invalidate this stylesheet's source without relying on `tenant:<id>:site`.
 * The header's theme switch reads the same entry, so it is offered exactly
 * when the stylesheet has a dark palette to switch to.
 */
export const getTenantTheme = async (
  tenantId: string
): Promise<TenantThemePalettes | null> => {
  "use cache";
  cacheLife({ stale: 30 });

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId) {
    return null;
  }

  cacheTag(tenantThemeCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.tenant.getTenant({
      tenant: { tenantId: normalizedTenantId },
    });

    if (!trimmed(response.tenantPublicId)) {
      return null;
    }

    return {
      dark: resolveTenantThemePalette(response.darkTheme),
      light: resolveTenantThemeColors(response.theme),
    };
  } catch (error) {
    if (!isExpectedNullableRpcError(error)) {
      // A cached fill must return a value. Drop the failed entry so the next
      // stylesheet request can recover as soon as the public API does.
      console.warn("[web-storefront] getTenantTheme failed", error);
      dropFailedCacheEntry();
    }

    return null;
  }
};

export const hasTenantDarkTheme = async (
  tenantId: string
): Promise<boolean> => {
  const theme = await getTenantTheme(tenantId);

  return theme?.dark !== undefined;
};

/**
 * What the site calls itself: the tenant's own name, or the catalog's stand-in
 * when the tenant has not set one and when the tenant read is unavailable.
 *
 * The stand-in is UI copy, so it cannot live inside {@link getTenantSiteInfo} —
 * that read is cached per tenant and knows nothing about the reader's language.
 */
export const getTenantSiteLabel = async (
  tenantId: string,
  locale: Locale
): Promise<string> => {
  const tenant = await getTenantSiteInfo(tenantId);
  const name = tenant?.name.trim();

  if (name) {
    return name;
  }

  const t = await getMessagesFor(locale);

  return t("storefront.common.site_fallback");
};

/**
 * Display zone for every date the public site shows a reader. One entry
 * point, so a page never falls back to the fixed `DEFAULT_TIME_ZONE` by
 * omission and the site agrees with the admin console about what the tenant's
 * wall clock is.
 *
 * An unavailable tenant read degrades to {@link DEFAULT_TIME_ZONE} rather than
 * to the host's zone, so the rendered wall clock never depends on where the
 * container runs. The read carries `tenant:<id>:site`, which the admin
 * API revalidates when the zone is saved (`tenantTimezoneRevalidateTags`), so a
 * change reaches the site without waiting for the cache to age out.
 */
export const getTenantDisplayTimeZone = async (
  tenantId: string
): Promise<string> => {
  const tenant = await getTenantSiteInfo(tenantId);

  return tenant?.timeZone ?? DEFAULT_TIME_ZONE;
};

/**
 * Where a tenant already read can sell an episode, in what currency, and
 * whether its prices include tax. A tenant that could not be read sells
 * nowhere, and quotes no price.
 */
export const tenantSales = (tenant: TenantSiteInfo | null): TenantSales =>
  tenant
    ? toTenantSales({
        ...tenant,
        taxIncluded: tenant.invoice.taxRateBps !== null,
      })
    : {
        app: false,
        currency: null,
        paymentProviders: [],
        taxIncluded: false,
        web: false,
      };

/**
 * Where the tenant can sell an episode right now, for a page that says what
 * each episode costs and where it is bought. A tenant that could not be read
 * sells nowhere.
 */
export const getTenantSales = async (tenantId: string): Promise<TenantSales> =>
  tenantSales(await getTenantSiteInfo(tenantId));

/**
 * The tenant's default UI locale, for server-side code that has to name a
 * language the reader did not choose. One entry point, the way
 * {@link getTenantDisplayTimeZone} is, so no call site names a language on its
 * own and the site agrees with the admin console about what the tenant's
 * default is.
 *
 * `proxy.ts` does **not** use this: it chooses the locale a path without a
 * prefix is served in before any route renders, where `"use cache"` reads are
 * unavailable, so it takes the `default_locale` that `GetTenantByDomain`
 * returns alongside the tenant id (`lib/tenant-resolution.ts`). Both paths
 * resolve to the same setting.
 *
 * An unavailable tenant read throws rather than naming a language of its own:
 * the caller is choosing what a reader sees, and a stand-in would show them a
 * site in the wrong language instead of the error the outage actually is. The
 * read carries `tenant:<id>:site`, which the admin API revalidates when the
 * default locale is saved (`tenantDefaultLocaleRevalidateTags`), so a change
 * reaches the site without waiting for the cache to age out.
 *
 * A caller that only decides whether a link carries a prefix chooses no
 * language, and uses {@link getTenantLinkDefaultLocale} instead.
 */
export const getTenantDefaultLocale = async (
  tenantId: string
): Promise<Locale> => {
  const tenant = await getTenantSiteInfo(tenantId);

  if (!tenant) {
    throw new Error(`tenant default locale is unavailable: ${tenantId}`);
  }

  return tenant.defaultLocale;
};

/**
 * The tenant's default UI locale for deciding whether a link carries a locale
 * prefix, or `null` while the tenant read is unavailable — which
 * `withLocalePrefix` answers by keeping the prefix.
 *
 * Unlike {@link getTenantDefaultLocale}, an unavailable read does not throw.
 * The site chrome builds every one of its links from this, and it renders on
 * every page under `(site)`, where a throw replaces the whole site with the
 * locale segment's error screen. A link that keeps the reader's own locale
 * names no language the reader did not choose, so not knowing the default
 * costs one redirect rather than the page.
 */
export const getTenantLinkDefaultLocale = async (
  tenantId: string
): Promise<Locale | null> => {
  const tenant = await getTenantSiteInfo(tenantId);

  return tenant?.defaultLocale ?? null;
};

/**
 * The UI locales the tenant's site offers, for server-side code that lists
 * every language a page is served in — the alternates, the sitemap,
 * `robots.txt`, the app-association document. It throws on an unavailable
 * tenant read, the way {@link getTenantDefaultLocale} does, since a stand-in
 * would list languages the tenant did not choose. The read carries
 * `tenant:<id>:site`, which the admin API revalidates when the set is saved,
 * alongside the default.
 *
 * `proxy.ts` does **not** use this, for the reason it does not use
 * {@link getTenantDefaultLocale}: it takes the `supported_locales` that
 * `GetTenantByDomain` returns alongside the tenant id.
 */
export const getTenantSupportedLocales = async (
  tenantId: string
): Promise<Locale[]> => {
  const tenant = await getTenantSiteInfo(tenantId);

  if (!tenant) {
    throw new Error(`tenant supported locales are unavailable: ${tenantId}`);
  }

  return tenant.supportedLocales;
};

/**
 * The UI locales the tenant's site offers, for the language switcher, or
 * `null` while the tenant read is unavailable. Like
 * {@link getTenantLinkDefaultLocale}, it does not throw: the switcher renders
 * on every page under `(site)`.
 */
export const getTenantLinkSupportedLocales = async (
  tenantId: string
): Promise<Locale[] | null> => {
  const tenant = await getTenantSiteInfo(tenantId);

  return tenant?.supportedLocales ?? null;
};

/**
 * How the tenant publishes reader comments. One entry point, the way
 * {@link getTenantDisplayTimeZone} is, so no episode page decides on its own
 * whether a comment section belongs there.
 *
 * An unavailable tenant read degrades to `disabled`. The setting rides on site
 * chrome, whose failure already renders the page with the tenant's defaults,
 * and a comment box whose every submission the API would refuse is worse for
 * the reader than a section that is briefly missing. The read carries
 * `tenant:<id>:site`, so a saved change reaches the site without waiting for
 * the cache to age out.
 */
export const getTenantCommentMode = async (
  tenantId: string
): Promise<TenantCommentMode> => {
  const tenant = await getTenantSiteInfo(tenantId);

  return tenant?.commentMode ?? "disabled";
};

/**
 * Whether the tenant shows a reader linked to an Author that Author's pages.
 * An unavailable read degrades to off, which only hides the way in from My
 * Page: the API answers the pages themselves from the stored setting. The
 * read carries `tenant:<id>:site`, which the API drops when the setting is
 * saved.
 */
export const getTenantCreatorPagesEnabled = async (
  tenantId: string
): Promise<boolean> => {
  const tenant = await getTenantSiteInfo(tenantId);

  return tenant?.creatorPagesEnabled ?? false;
};

/**
 * Which ratings the tenant makes a reader prove an age for. One entry point,
 * the way {@link getTenantDisplayTimeZone} is, so no screen decides on its own
 * whether to ask for a birth date. An unavailable read degrades to `none`,
 * which only stops a form asking — the server still withholds every body.
 */
export const getTenantAgeVerification = async (
  tenantId: string
): Promise<TenantAgeVerification> => {
  const tenant = await getTenantSiteInfo(tenantId);

  return tenant?.ageVerification ?? "none";
};

/** Whether the site takes new readers, and what it tells a visitor if not. */
export type TenantSignUp =
  | { open: true }
  | {
      /** The tenant's notice, or absent for the site's default copy. */
      message?: string;
      open: false;
    };

/**
 * Whether a sign-up form belongs on the page. One entry point, the way
 * {@link getTenantDisplayTimeZone} is, so no screen decides on its own whether
 * to offer one.
 *
 * An unavailable read degrades to open, which only keeps the form showing: the
 * API still refuses a sign-up while the tenant has closed it, and the form's
 * action shows the notice then. The read carries `tenant:<id>:site`, which the
 * API drops when the tenant saves the setting.
 */
export const getTenantSignUp = async (
  tenantId: string
): Promise<TenantSignUp> => {
  const tenant = await getTenantSiteInfo(tenantId);

  if (!tenant || tenant.signUpOpen) {
    return { open: true };
  }

  return tenant.signUpClosedMessage
    ? { message: tenant.signUpClosedMessage, open: false }
    : { open: false };
};

/**
 * The client ID the site signs a reader in with, per provider the tenant
 * offers. An unavailable read offers none, and the email form stays.
 */
export const getTenantSignInClients = async (
  tenantId: string
): Promise<Partial<Record<SignInProvider, string>>> => {
  const tenant = await getTenantSiteInfo(tenantId);
  const clients: Partial<Record<SignInProvider, string>> = {};

  if (tenant?.appleServicesId) {
    clients.apple = tenant.appleServicesId;
  }

  if (tenant?.googleWebClientId) {
    clients.google = tenant.googleWebClientId;
  }

  if (tenant?.microsoftClientId) {
    clients.microsoft = tenant.microsoftClientId;
  }

  return clients;
};

/**
 * The pages a sign-up asks the reader to agree to. One entry point, the way
 * {@link getTenantDisplayTimeZone} is, so no screen decides on its own whether
 * consent is asked for.
 *
 * An unavailable read degrades to no pages, which only stops the form asking:
 * the server still refuses a sign-up that carries no consent where the tenant
 * names a page. The read carries `tenant:<id>:site`, which the API drops when a
 * nomination or a named page changes.
 */
export const getTenantLegalPages = async (
  tenantId: string,
  locale: Locale
): Promise<TenantLegalPages> => {
  "use cache";
  cacheLife({ stale: 30 });

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId) {
    return {};
  }

  cacheTag(tenantSiteCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.tenant.getTenantLegalPages({
      locale,
      tenant: { tenantId: normalizedTenantId },
    });

    return {
      privacyPage: toTenantLegalPage(response.privacyPage),
      termsPage: toTenantLegalPage(response.termsPage),
    };
  } catch (error) {
    if (!isExpectedNullableRpcError(error)) {
      console.warn("[web-storefront] getTenantLegalPages failed", error);
      dropFailedCacheEntry();
    }

    return {};
  }
};

/**
 * The pages a sign-up asks consent to, each once: a page named for both roles
 * is one page, and the API takes exactly one version of it.
 */
export const consentPages = ({
  privacyPage,
  termsPage,
}: TenantLegalPages): TenantLegalPage[] => [
  ...(termsPage ? [termsPage] : []),
  ...(privacyPage && privacyPage.versionId !== termsPage?.versionId
    ? [privacyPage]
    : []),
];

/**
 * The versions a sign-up would ask consent to right now, read past the cache.
 * The cached read can hold a version the tenant has since superseded, and a
 * sign-up must record only text the reader could have been shown.
 */
export const readConsentPageVersionIds = async (
  tenantId: string,
  locale: Locale
): Promise<string[]> => {
  const response = await apiClient.tenant.getTenantLegalPages(
    {
      locale,
      tenant: { tenantId: tenantId.trim() },
    },
    await buildClientAddressHeaders()
  );

  return consentPages({
    privacyPage: toTenantLegalPage(response.privacyPage),
    termsPage: toTenantLegalPage(response.termsPage),
  }).map((page) => page.versionId);
};

/**
 * The VAPID public key a browser subscribes to Web Push with, or `null` when
 * the platform has not configured Web Push. One entry point, the way
 * {@link getTenantDisplayTimeZone} is, so no screen decides on its own whether
 * browser notifications can be offered.
 *
 * An unavailable tenant read degrades to `null`, the same answer an unset key
 * gives: a switch whose subscription the API would refuse is worse for the
 * reader than one that is briefly missing. The read carries `tenant:<id>:site`,
 * so a platform that configures Web Push serves the switch as soon as that
 * entry ages out.
 */
export const getTenantWebPushPublicKey = async (
  tenantId: string
): Promise<string | null> => {
  const tenant = await getTenantSiteInfo(tenantId);

  return tenant?.webPushVapidPublicKey ?? null;
};

/**
 * The origin every URL that leaves this site is written against — the address
 * a reader pastes into a chat, and the one a crawler fetches an Open Graph
 * image from. One entry point, the way {@link getTenantDisplayTimeZone} is, so
 * no screen decides on its own where the tenant lives.
 *
 * It is the tenant's stored domain rather than the request's `Host`, which is
 * the same choice the Go server makes when it writes a link into mail
 * (`outbox`): a reader who reached the site through some other name still
 * shares the address the tenant publishes under. The scheme is
 * `PUBLIRA_TENANT_URL_SCHEME`, `https` when unset.
 *
 * `null` where the tenant read is unavailable or the domain is unset. Both
 * cases leave a caller with no address to write, and the controls that need one
 * — sharing, Open Graph — are absent for that request rather than pointing at
 * a guess.
 */
export const getTenantPublicOrigin = async (
  tenantId: string
): Promise<string | null> => {
  const tenant = await getTenantSiteInfo(tenantId);

  if (!tenant) {
    return null;
  }

  return tenantOrigin(tenant.domain);
};
