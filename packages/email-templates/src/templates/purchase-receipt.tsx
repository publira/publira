import type { Locale } from "@publira/i18n";
import {
  formatBasisPoints,
  formatDateTime,
  formatPrice,
  listSupportedCurrencies,
} from "@publira/utils";
import type { JSX } from "react";
import { z } from "zod";

import { EmailButton } from "../button";
import { EmailLayout } from "../layout";
import { emailMessage } from "../messages";
import type { Messages } from "../messages";
import {
  EmailDetail,
  EmailDetailList,
  EmailFallbackLink,
  EmailHeading,
  EmailIntro,
  EmailMeta,
} from "../text";
import {
  displayNameField,
  httpUrlField,
  instantField,
  optionalCatalogTitleField,
  optionalSingleLineField,
  seriesBundleEpisodesField,
} from "./fields";

export const purchaseReceiptDataSchema: z.ZodObject<
  {
    amount: z.ZodNumber;
    coin_name: z.ZodDefault<z.ZodString>;
    coin_pack_bonus_coins: z.ZodDefault<z.ZodNumber>;
    coin_pack_coins: z.ZodDefault<z.ZodNumber>;
    coins_expire_at: z.ZodDefault<
      z.ZodUnion<readonly [z.ZodLiteral<"">, z.ZodString]>
    >;
    currency: z.ZodString;
    episode_title: z.ZodDefault<
      z.ZodUnion<readonly [z.ZodLiteral<"">, z.ZodString]>
    >;
    expires_at: z.ZodUnion<readonly [z.ZodLiteral<"">, z.ZodString]>;
    invoice_legal_name: z.ZodDefault<z.ZodString>;
    invoice_registration_number: z.ZodDefault<z.ZodString>;
    is_test: z.ZodBoolean;
    is_tip: z.ZodDefault<z.ZodBoolean>;
    library_url: z.ZodString;
    purchased_at: z.ZodString;
    series_bundle_episode_count: z.ZodDefault<z.ZodNumber>;
    series_bundle_episodes: ReturnType<typeof seriesBundleEpisodesField>;
    series_title: z.ZodDefault<
      z.ZodUnion<readonly [z.ZodLiteral<"">, z.ZodString]>
    >;
    tax_amount: z.ZodDefault<z.ZodNumber>;
    tax_rate_bps: z.ZodDefault<z.ZodNumber>;
    tenant_name: z.ZodString;
    volume_title: z.ZodDefault<
      z.ZodUnion<readonly [z.ZodLiteral<"">, z.ZodString]>
    >;
  },
  z.core.$strip
> = z
  .object({
    /** The price paid, an integer in the minor unit of `currency`. */
    amount: z
      .number()
      .int({ error: "amount must be an integer in the minor unit" })
      .min(0, { error: "amount must not be negative" }),
    /**
     * The pack of coins bought: its coins and bonus coins, the tenant's word
     * for them, and when they stop being spendable. 0 and empty on any other
     * purchase.
     */
    coin_name: optionalSingleLineField("coin_name", 30).default(""),
    coin_pack_bonus_coins: z
      .number()
      .int({ error: "coin_pack_bonus_coins must be an integer" })
      .min(0, { error: "coin_pack_bonus_coins must not be negative" })
      .default(0),
    coin_pack_coins: z
      .number()
      .int({ error: "coin_pack_coins must be an integer" })
      .min(0, { error: "coin_pack_coins must not be negative" })
      .default(0),
    coins_expire_at: z
      .union([z.literal(""), instantField("coins_expire_at")])
      .default(""),
    currency: z
      .string()
      .trim()
      .refine((value) => listSupportedCurrencies().includes(value), {
        error: "currency must be an ISO 4217 code",
      }),
    /**
     * What was bought is one episode, one volume, the rest of a series, or a
     * pack of coins: the title of the episode or the volume bought is filled
     * in, the number of episodes the rest of the series held, or the coins of
     * the pack, and the others are empty, 0, or left out.
     */
    episode_title: optionalCatalogTitleField("episode_title").default(""),
    /** Empty for a purchase with no reading period. */
    expires_at: z.union([z.literal(""), instantField("expires_at")]),
    /**
     * The name the tenant issues invoices under and its registration number
     * under the qualified invoice system, as they stand when the receipt is
     * sent. Empty where the tenant has entered none.
     */
    invoice_legal_name: optionalSingleLineField(
      "invoice_legal_name",
      200
    ).default(""),
    invoice_registration_number: optionalSingleLineField(
      "invoice_registration_number",
      32
    ).default(""),
    /** Whether the purchase was paid in the payment provider's test mode. */
    is_test: z.boolean({ error: "is_test must be a boolean" }),
    /**
     * Whether the purchase is a tip to the Authors of the episode
     * `episode_title` names, which the receipt words as a tip rather than as
     * a purchase. Left out by a server that predates tips.
     */
    is_tip: z.boolean({ error: "is_tip must be a boolean" }).default(false),
    library_url: httpUrlField("library_url"),
    purchased_at: instantField("purchased_at"),
    series_bundle_episode_count: z
      .number()
      .int({ error: "series_bundle_episode_count must be an integer" })
      .min(0, { error: "series_bundle_episode_count must not be negative" })
      .default(0),
    series_bundle_episodes: seriesBundleEpisodesField("series_bundle_episodes"),
    /** Empty on a purchase of a pack, which is of no series. */
    series_title: optionalCatalogTitleField("series_title").default(""),
    /**
     * The tax `amount` includes, in the minor unit of `currency`, at the rate
     * the purchase recorded, in basis points. Both 0 for a purchase made
     * without a rate.
     */
    tax_amount: z
      .number()
      .int({ error: "tax_amount must be an integer in the minor unit" })
      .min(0, { error: "tax_amount must not be negative" })
      .default(0),
    tax_rate_bps: z
      .number()
      .int({ error: "tax_rate_bps must be an integer" })
      .min(0, { error: "tax_rate_bps must not be negative" })
      .max(10_000, { error: "tax_rate_bps must be at most 10000" })
      .default(0),
    tenant_name: displayNameField("tenant_name"),
    volume_title: optionalCatalogTitleField("volume_title").default(""),
  })
  .refine(
    (data) =>
      [
        data.episode_title !== "",
        data.volume_title !== "",
        data.series_bundle_episode_count > 0,
        data.coin_pack_coins > 0,
      ].filter(Boolean).length === 1,
    {
      error:
        "exactly one of episode_title, volume_title, series_bundle_episode_count, and coin_pack_coins is required",
    }
  )
  .refine((data) => data.coin_pack_coins > 0 === (data.series_title === ""), {
    error: "series_title is required on every purchase but a pack's",
  })
  .refine((data) => data.coin_pack_coins > 0 || data.coin_name === "", {
    error: "coin_name names the coins of a pack, and nothing else",
  })
  .refine((data) => !data.is_tip || data.episode_title !== "", {
    error: "a tip names the episode whose Authors it went to",
  });

export type PurchaseReceiptData = z.output<typeof purchaseReceiptDataSchema>;

export interface PurchaseReceiptEmailProps {
  data: PurchaseReceiptData;
  locale: Locale;
  messages: Messages;
  timeZone: string;
}

/**
 * What the receipt names as bought: the episode, the volume, the series, or
 * the tenant's coins.
 */
const purchasedTitle = (data: PurchaseReceiptData): string => {
  if (data.coin_pack_coins > 0) {
    return data.coin_name;
  }

  if (data.episode_title !== "") {
    return data.episode_title;
  }

  return data.volume_title === "" ? data.series_title : data.volume_title;
};

export const purchaseReceiptPreview = (
  data: PurchaseReceiptData,
  messages: Messages
): string =>
  emailMessage(
    messages,
    data.is_tip
      ? "email.purchase_receipt.tip_preview"
      : "email.purchase_receipt.preview",
    { title: purchasedTitle(data) }
  );

const PurchasedItem = ({
  data,
  messages,
}: {
  data: PurchaseReceiptData;
  messages: Messages;
}) => {
  if (data.coin_pack_coins > 0) {
    return emailMessage(messages, "email.purchase_receipt.coin_pack", {
      bonus: data.coin_pack_bonus_coins,
      coin_name: data.coin_name,
      count: data.coin_pack_coins + data.coin_pack_bonus_coins,
    });
  }

  if (data.is_tip) {
    return emailMessage(messages, "email.purchase_receipt.tip", {
      episode_title: data.episode_title,
    });
  }

  if (data.episode_title !== "") {
    return emailMessage(messages, "email.purchase_receipt.episode", {
      episode_title: data.episode_title,
    });
  }

  if (data.volume_title !== "") {
    return emailMessage(messages, "email.purchase_receipt.volume", {
      volume_title: data.volume_title,
    });
  }

  return emailMessage(messages, "email.purchase_receipt.series_bundle", {
    count: data.series_bundle_episode_count,
  });
};

/**
 * The receipt a reader is sent for a purchase. The price names its currency by
 * code beside the symbol, because a symbol such as `$` stands for more than
 * one currency, and a purchase with no reading period has no line saying when
 * it ends. A purchase paid in the provider's test mode, which the documented
 * setup asks an operator to make, says it charged nothing, so its price paid is
 * not read as money taken. A purchase of a pack of coins names no series, and
 * says until when its coins can be spent, which a prepaid instrument has to
 * state. A purchase that recorded a tax rate states the tax its price
 * includes, and the tenant's legal name and registration number each have a
 * line where the tenant has entered them. A tip to the Authors of an episode
 * is worded as a tip throughout, since the reader bought nothing.
 */
export const PurchaseReceiptEmail = ({
  data,
  locale,
  messages,
  timeZone,
}: PurchaseReceiptEmailProps): JSX.Element => (
  <EmailLayout
    brand={data.tenant_name}
    locale={locale}
    messages={messages}
    preview={purchaseReceiptPreview(data, messages)}
  >
    <EmailHeading>
      {emailMessage(
        messages,
        data.is_tip
          ? "email.purchase_receipt.tip_heading"
          : "email.purchase_receipt.heading"
      )}
    </EmailHeading>
    <EmailIntro>
      {emailMessage(
        messages,
        data.is_tip
          ? "email.purchase_receipt.tip_intro"
          : "email.purchase_receipt.intro",
        { tenant_name: data.tenant_name }
      )}
    </EmailIntro>
    {data.is_test ? (
      <EmailMeta>
        {emailMessage(messages, "email.purchase_receipt.test_notice")}
      </EmailMeta>
    ) : null}
    {data.series_title === "" ? null : (
      <EmailDetail>
        {emailMessage(messages, "email.purchase_receipt.series", {
          series_title: data.series_title,
        })}
      </EmailDetail>
    )}
    <EmailDetail>
      <PurchasedItem data={data} messages={messages} />
    </EmailDetail>
    {data.series_bundle_episodes.length === 0 ? null : (
      <EmailDetailList>
        {data.series_bundle_episodes.map((episode) => (
          <li key={`${episode.number} ${episode.title}`}>
            {emailMessage(
              messages,
              "email.purchase_receipt.series_bundle_episode",
              { episode_title: episode.title, number: episode.number }
            )}
          </li>
        ))}
      </EmailDetailList>
    )}
    <EmailDetail>
      {emailMessage(
        messages,
        data.is_tip
          ? "email.purchase_receipt.tip_amount"
          : "email.purchase_receipt.amount",
        {
          amount: formatPrice(data.amount, { currency: data.currency, locale }),
          currency: data.currency,
        }
      )}
    </EmailDetail>
    {data.tax_rate_bps > 0 ? (
      <EmailDetail>
        {emailMessage(messages, "email.purchase_receipt.tax", {
          amount: formatPrice(data.tax_amount, {
            currency: data.currency,
            locale,
          }),
          rate: formatBasisPoints(data.tax_rate_bps, { locale }),
        })}
      </EmailDetail>
    ) : null}
    <EmailDetail>
      {emailMessage(
        messages,
        data.is_tip
          ? "email.purchase_receipt.tip_given_at"
          : "email.purchase_receipt.purchased_at",
        {
          purchased_at: formatDateTime(data.purchased_at, { locale, timeZone }),
        }
      )}
    </EmailDetail>
    {data.expires_at === "" ? null : (
      <EmailDetail>
        {emailMessage(messages, "email.purchase_receipt.expires_at", {
          expires_at: formatDateTime(data.expires_at, { locale, timeZone }),
        })}
      </EmailDetail>
    )}
    {data.coins_expire_at === "" ? null : (
      <EmailDetail>
        {emailMessage(messages, "email.purchase_receipt.coins_expire_at", {
          expires_at: formatDateTime(data.coins_expire_at, {
            locale,
            timeZone,
          }),
        })}
      </EmailDetail>
    )}
    {data.invoice_legal_name === "" ? null : (
      <EmailDetail>
        {emailMessage(messages, "email.purchase_receipt.issuer", {
          legal_name: data.invoice_legal_name,
        })}
      </EmailDetail>
    )}
    {data.invoice_registration_number === "" ? null : (
      <EmailDetail>
        {emailMessage(messages, "email.purchase_receipt.registration_number", {
          registration_number: data.invoice_registration_number,
        })}
      </EmailDetail>
    )}
    <EmailButton href={data.library_url}>
      {emailMessage(messages, "email.purchase_receipt.action")}
    </EmailButton>
    <EmailFallbackLink href={data.library_url}>
      {emailMessage(messages, "email.purchase_receipt.fallback_link")}
    </EmailFallbackLink>
  </EmailLayout>
);
