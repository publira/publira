import type { Locale } from "@publira/i18n";
import { LinkButton } from "@publira/ui-components/button";
import { FormMessage } from "@publira/ui-components/form-message";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTime, formatPrice } from "@publira/utils";
import { Suspense } from "react";

import * as ListPagination from "#components/list-pagination";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { PaidPrice } from "#components/paid-price";
import { episodePath } from "#lib/episode-path";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import type { StorefrontMessageAccessor } from "#lib/messages";
import type { PurchaseItem } from "#lib/purchases";

import { purchasesListHref } from "../_lib/search-params";
import { PurchaseTax } from "./purchase-tax";
import type { PurchaseIssuer } from "./purchase-tax";
import { RentalTimeLeft } from "./rental-time-left";

/**
 * The Route Handler that answers every purchase the library lists as CSV. It
 * sits outside the locale tree, so the path carries no prefix and the language
 * goes in the query instead. The link is a
 * plain navigation: the CSV arrives as an attachment and the sign-in redirect
 * as a page, which a `download` attribute would save as a file instead.
 */
const PURCHASES_CSV_PATH = "/api/v1/my/purchases/csv";

interface PurchaseLibraryProps {
  /** The screen was reached from a download that could not be read whole. */
  downloadFailed?: boolean;
  issuer: PurchaseIssuer;
  listErrorMessage?: string;
  /** The library's language, which the download reads the titles in. */
  locale: Locale;
  nextToken: string;
  previousToken: string;
  purchases: PurchaseItem[];
  timeZone: string;
  /**
   * The cursor this page was opened with. An empty page reached through one
   * is a page past the reader's purchases rather than a reader with none.
   */
  token: string;
}

/**
 * The pagination, and the one component on this screen that resolves the
 * accessor: an `aria-label` cannot be a node. The key stays written out here,
 * beside the call that reads it.
 */
const PurchasePagination = async ({
  nextToken,
  previousToken,
}: {
  nextToken: string;
  previousToken: string;
}) => {
  const t = await getMessages();

  return (
    <ListPagination.Root aria-label={t("storefront.library.pagination_aria")}>
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <ListPagination.Step
          href={previousToken ? purchasesListHref(previousToken) : ""}
        >
          <Message message="storefront.common.previous_page" />
        </ListPagination.Step>
      </Suspense>
      <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
        <ListPagination.Step
          href={nextToken ? purchasesListHref(nextToken) : ""}
        >
          <Message message="storefront.common.next_page" />
        </ListPagination.Step>
      </Suspense>
    </ListPagination.Root>
  );
};

/** Where a purchase's row links to, with the label and the title it shows. */
interface PurchasedItemLink {
  href: string;
  open: string;
  title: string;
}

/**
 * Where a card leads, and what it calls the purchase: an episode opens
 * itself, while a volume and the rest of a series open the series page, which
 * lists every episode the purchase holds. A pack of coins leads nowhere: it
 * is the coins it granted, under the tenant's word for them.
 */
const purchasedItemLink = (
  { item, series }: PurchaseItem,
  t: StorefrontMessageAccessor
): PurchasedItemLink => {
  const seriesHref = `/series/${series.publicId}`;

  switch (item.kind) {
    case "coin_pack": {
      return {
        href: "",
        open: "",
        title: t("storefront.library.coin_pack_title", {
          bonus: item.bonusCoins,
          coin_name: item.coinName,
          count: item.coins + item.bonusCoins,
        }),
      };
    }

    case "volume": {
      return {
        href: seriesHref,
        open: t("storefront.library.open_series"),
        title: item.title,
      };
    }

    case "series_bundle": {
      return {
        href: seriesHref,
        open: t("storefront.library.open_series"),
        title: t("storefront.library.series_bundle_title", {
          count: item.episodeCount,
        }),
      };
    }

    default: {
      return {
        href: episodePath(series.publicId, item.publicId),
        open: t("storefront.library.open_episode"),
        title: `#${item.orderIndex} ${item.title}`,
      };
    }
  }
};

/** The purchase's `kind` in the reader's words. */
const PurchaseKindLabel = ({
  kind,
  t,
}: {
  kind: PurchaseItem["kind"];
  t: StorefrontMessageAccessor;
}) => {
  switch (kind) {
    case "rental": {
      return t("storefront.library.kind_rental");
    }

    case "tip": {
      return t("storefront.library.kind_tip");
    }

    default: {
      return t("storefront.library.kind_purchase");
    }
  }
};

/**
 * Where the purchase stands, in the words its badge uses. A refund staff asked
 * for revokes the purchase before the payment provider reports it, so a
 * purchase revoked with a refund still waiting is `refund_requested`, told
 * apart from one the provider has refunded and from one revoked for another
 * reason, such as a dispute with the reader's bank. A pack of coins and a tip
 * open nothing to read, so neither is readable or expired.
 */
const purchaseStatus = (
  purchase: PurchaseItem
):
  | "canceled"
  | "expired"
  | "readable"
  | "refund_requested"
  | "refunded"
  | undefined => {
  if (purchase.refundedAt) {
    return "refunded";
  }

  if (purchase.revokedAt) {
    return purchase.refundRequestedAmount > 0 ? "refund_requested" : "canceled";
  }

  if (purchase.item.kind === "coin_pack" || purchase.kind === "tip") {
    return undefined;
  }

  return purchase.isActive ? "readable" : "expired";
};

const MUTED_BADGE =
  "rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground";

const PurchaseStatusBadge = ({ purchase }: { purchase: PurchaseItem }) => {
  switch (purchaseStatus(purchase)) {
    case "refunded": {
      return (
        <span className={MUTED_BADGE}>
          <Suspense fallback={<SkeletonLine className="h-3 w-14" />}>
            <Message message="storefront.library.refunded" />
          </Suspense>
        </span>
      );
    }

    case "refund_requested": {
      return (
        <span className={MUTED_BADGE}>
          <Suspense fallback={<SkeletonLine className="h-3 w-24" />}>
            <Message message="storefront.library.refund_requested" />
          </Suspense>
        </span>
      );
    }

    case "canceled": {
      return (
        <span className={MUTED_BADGE}>
          <Suspense fallback={<SkeletonLine className="h-3 w-14" />}>
            <Message message="storefront.library.canceled" />
          </Suspense>
        </span>
      );
    }

    case "readable": {
      return (
        <span className="rounded-full bg-success/15 px-2 py-1 text-xs font-medium text-success">
          <Suspense fallback={<SkeletonLine className="h-3 w-14" />}>
            <Message message="storefront.library.readable" />
          </Suspense>
        </span>
      );
    }

    case "expired": {
      return (
        <span className={MUTED_BADGE}>
          <Suspense fallback={<SkeletonLine className="h-3 w-14" />}>
            <Message message="storefront.library.expired" />
          </Suspense>
        </span>
      );
    }

    default: {
      return null;
    }
  }
};

/**
 * What the badge alone cannot say, above the link to what was bought, so a
 * reader learns it before following the link: a refund staff asked for that
 * the payment provider has yet to report, apart from what the provider has
 * reported refunded, and, on a purchase that no longer opens anything, that
 * reading again takes a new way in. A refund in part leaves the purchase
 * readable, so its pending amount is said on a readable purchase too.
 */
const PurchaseNotes = ({
  locale,
  opensNothing,
  purchase,
}: {
  locale: Locale;
  opensNothing: boolean;
  purchase: PurchaseItem;
}) => {
  const { currency, refundRequestedAmount, refundedAmount, revokedAt } =
    purchase;

  const revoked = Boolean(revokedAt) && !opensNothing;

  if (refundRequestedAmount <= 0 && refundedAmount <= 0 && !revoked) {
    return null;
  }

  return (
    <div className="mt-4 grid gap-1 text-sm">
      {refundRequestedAmount > 0 ? (
        <p>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message
              message="storefront.library.refund_requested_note"
              values={{
                amount: formatPrice(refundRequestedAmount, {
                  currency,
                  locale,
                }),
              }}
            />
          </Suspense>
        </p>
      ) : null}
      {refundedAmount > 0 ? (
        <p>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message
              message="storefront.library.refunded_note"
              values={{
                amount: formatPrice(refundedAmount, { currency, locale }),
              }}
            />
          </Suspense>
        </p>
      ) : null}
      {revoked ? (
        <p className="text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="storefront.library.revoked_note" />
          </Suspense>
        </p>
      ) : null}
    </div>
  );
};

const PurchaseCard = async ({
  issuer,
  purchase,
  timeZone,
}: {
  issuer: PurchaseIssuer;
  purchase: PurchaseItem;
  timeZone: string;
}) => {
  const locale = await getLocale();
  const t = await getMessagesFor(locale);
  const { href, open, title } = purchasedItemLink(purchase, t);
  // A pack is no reading right: it neither expires nor is read, so it says
  // when it was bought and what was paid, and whether it was refunded. A tip
  // is none either, and it is the one of the two that has a type to name.
  const isCoinPack = purchase.item.kind === "coin_pack";
  const isTip = purchase.kind === "tip";
  const opensNothing = isCoinPack || isTip;

  const expiryLabel = purchase.expiresAt
    ? formatDateTime(purchase.expiresAt, { fallback: "-", locale, timeZone })
    : t("storefront.library.no_expiry");

  return (
    <article className="border border-border/70 bg-background p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {purchase.series.title ? (
            <p className="text-xs text-muted-foreground">
              {purchase.series.title}
            </p>
          ) : null}
          <h3 className="mt-1 font-medium">
            {href ? (
              <LocaleLink className="hover:underline" href={href}>
                {title}
              </LocaleLink>
            ) : (
              title
            )}
          </h3>
        </div>
        <PurchaseStatusBadge purchase={purchase} />
      </div>
      <dl className="mt-4 grid gap-2 text-sm text-muted-foreground sm:grid-cols-4">
        {isCoinPack ? null : (
          <div>
            <dt>{t("storefront.library.kind")}</dt>
            <dd className="mt-1 text-foreground">
              <PurchaseKindLabel kind={purchase.kind} t={t} />
            </dd>
          </div>
        )}
        <div>
          <dt>{t("storefront.library.purchased_at")}</dt>
          <dd className="mt-1 text-foreground">
            {formatDateTime(purchase.purchasedAt, {
              fallback: "-",
              locale,
              timeZone,
            })}
          </dd>
        </div>
        <div>
          <dt>{t("storefront.library.price")}</dt>
          <dd className="mt-1 text-foreground">
            {purchase.coinsSpent ? (
              t("storefront.library.coins_spent", {
                coin_name: purchase.coinsSpent.coinName,
                count: purchase.coinsSpent.count,
              })
            ) : (
              <PaidPrice
                currency={purchase.currency}
                listPrice={purchase.listPrice}
                locale={locale}
                price={purchase.priceAtPurchase}
                promotionCode={purchase.promotionCode}
                t={t}
              />
            )}
          </dd>
        </div>
        {opensNothing || !purchase.revokedAt ? null : (
          <div>
            <dt>
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message message="storefront.library.access_ended_at" />
              </Suspense>
            </dt>
            <dd className="mt-1 text-foreground">
              {formatDateTime(purchase.revokedAt, {
                fallback: "-",
                locale,
                timeZone,
              })}
            </dd>
          </div>
        )}
        {opensNothing || purchase.revokedAt ? null : (
          <div>
            <dt>{t("storefront.library.expires_at")}</dt>
            <dd className="mt-1 text-foreground">
              {expiryLabel}
              {purchase.kind === "rental" &&
              purchase.isActive &&
              purchase.expiresAt ? (
                <RentalTimeLeft expiresAt={purchase.expiresAt} />
              ) : null}
            </dd>
          </div>
        )}
        <PurchaseTax
          issuer={issuer}
          locale={locale}
          purchase={purchase}
          t={t}
        />
      </dl>
      <PurchaseNotes
        locale={locale}
        opensNothing={opensNothing}
        purchase={purchase}
      />
      {href ? (
        <div className="mt-4">
          <LocaleLink
            className="text-sm text-primary underline-offset-4 hover:underline"
            href={href}
          >
            {open}
          </LocaleLink>
        </div>
      ) : null}
    </article>
  );
};

/**
 * The bookshelf is what the reader can read now, which a pack of coins is not,
 * so every pack is listed under the purchase history. It is drawn from the
 * page the RPC answered, which has no filter for what is readable, so its
 * description says it covers this page.
 */
const onShelf = (purchase: PurchaseItem): boolean =>
  purchase.isActive && purchase.item.kind !== "coin_pack";

export const PurchaseLibrary = ({
  downloadFailed = false,
  issuer,
  listErrorMessage,
  locale,
  nextToken,
  previousToken,
  purchases,
  timeZone,
  token,
}: PurchaseLibraryProps) => {
  const activePurchases = purchases.filter(onShelf);
  const expiredPurchases = purchases.filter((purchase) => !onShelf(purchase));
  const isEmpty = !listErrorMessage && purchases.length === 0;
  const hasOtherPage = Boolean(previousToken || nextToken);

  return (
    <div className="space-y-6">
      {listErrorMessage ? (
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="storefront.library.list_error" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {listErrorMessage}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      ) : null}
      {isEmpty && token ? (
        <section className="border border-dashed border-border bg-muted/20 p-6 text-center text-sm text-muted-foreground">
          <p>
            <Suspense fallback={<SkeletonLine className="mx-auto h-4 w-56" />}>
              <Message message="storefront.library.page_empty" />
            </Suspense>
          </p>
          {hasOtherPage ? null : (
            <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
              <LocaleLink
                className="mt-4 inline-flex text-sm text-primary underline-offset-4 hover:underline"
                href={purchasesListHref("")}
              >
                <Message message="storefront.library.first_page" />
              </LocaleLink>
            </Suspense>
          )}
        </section>
      ) : null}
      {isEmpty && !token ? (
        <section className="border border-dashed border-border bg-muted/20 p-6">
          <h2 className="text-lg font-semibold">
            <Suspense fallback={<SkeletonLine className="h-6 w-40" />}>
              <Message message="storefront.library.empty_title" />
            </Suspense>
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message message="storefront.library.empty_description" />
            </Suspense>
          </p>
          <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
            <LocaleLink
              className="mt-4 inline-flex text-sm text-primary underline-offset-4 hover:underline"
              href="/series"
            >
              <Message message="storefront.common.find_series" />
            </LocaleLink>
          </Suspense>
        </section>
      ) : null}
      {downloadFailed ? (
        <FormMessage variant="destructive">
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="storefront.library.download_failed" />
          </Suspense>
        </FormMessage>
      ) : null}
      {!listErrorMessage && purchases.length > 0 ? (
        <div className="flex justify-end">
          <Suspense fallback={<SkeletonButton className="w-40" />}>
            <LinkButton
              href={`${PURCHASES_CSV_PATH}?${new URLSearchParams({ locale })}`}
              variant="outline"
            >
              <Message message="storefront.library.download_csv" />
            </LinkButton>
          </Suspense>
        </div>
      ) : null}
      {activePurchases.length > 0 ? (
        <section className="border border-border bg-card p-6">
          <div className="mb-4">
            <h2 className="text-lg font-semibold">
              <Suspense fallback={<SkeletonLine className="h-6 w-32" />}>
                <Message message="storefront.library.shelf_heading" />
              </Suspense>
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                <Message message="storefront.library.shelf_description" />
              </Suspense>
            </p>
          </div>
          <div className="grid gap-3">
            {activePurchases.map((purchase) => (
              <PurchaseCard
                issuer={issuer}
                key={purchase.id}
                purchase={purchase}
                timeZone={timeZone}
              />
            ))}
          </div>
        </section>
      ) : null}
      {expiredPurchases.length > 0 ? (
        <section className="border border-border bg-card p-6">
          <div className="mb-4">
            <h2 className="text-lg font-semibold">
              <Suspense fallback={<SkeletonLine className="h-6 w-32" />}>
                <Message message="storefront.library.history_heading" />
              </Suspense>
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                <Message message="storefront.library.history_description" />
              </Suspense>
            </p>
          </div>
          <div className="grid gap-3">
            {expiredPurchases.map((purchase) => (
              <PurchaseCard
                issuer={issuer}
                key={purchase.id}
                purchase={purchase}
                timeZone={timeZone}
              />
            ))}
          </div>
        </section>
      ) : null}
      {!listErrorMessage && (purchases.length > 0 || hasOtherPage) ? (
        <Suspense fallback={<ListPagination.Skeleton />}>
          <PurchasePagination
            nextToken={nextToken}
            previousToken={previousToken}
          />
        </Suspense>
      ) : null}
    </div>
  );
};
