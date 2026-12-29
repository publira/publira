/**
 * Shared zod pieces for web-admin Server Action forms that are not
 * auth-specific. Resource schemas compose these and keep the screen's own
 * messages / limits at the call site.
 */

import { isSameOriginPath, plainDateOrNull } from "@publira/utils";
import { z } from "zod";

import { MAX_CREDIT_SHARE_BPS } from "./credit-share";
import type { CropRect } from "./crop-rect";
import { isCropRectField, parseCropRect } from "./crop-rect";
import { imageContentType } from "./image-format";
import { MAX_INT32 } from "./int32";
import type { SeriesCreatorCredit } from "./series";

/**
 * Signed decimal integers only. `Number()` alone would also accept `0x10`,
 * `1e3`, and `Infinity`.
 */
const INTEGER_RE = /^[+-]?\d+$/u;

/**
 * Whether a posted field is text. A field the form did not post reads as
 * `null` or `undefined`, and a file input posts a `File`; neither is text.
 */
export const isFormText = (value: unknown): value is string =>
  typeof value === "string";

/**
 * `tooLongMessage` defaults to `message`, which is right wherever the length
 * bound is a backstop the UI already keeps a field inside. Pass it where the
 * bound is small enough for an editor to reach on purpose: "… is required." is
 * not an answer to a name that was typed and is merely too long.
 */
export const requiredTrimmedString = (
  message: string,
  maxLength = 255,
  tooLongMessage = message
): z.ZodType<string, unknown> =>
  z
    .string({ error: message })
    .trim()
    .min(1, message)
    .max(maxLength, tooLongMessage);

/**
 * A record's internal ID (a UUID), as a hidden form field carries it. A blank
 * or malformed value is refused with `message` rather than sent to the API.
 * `guid` checks the shape only: the API accepts any UUID, and seeded IDs are
 * not RFC-versioned.
 */
export const requiredRecordId = (
  message?: string
): z.ZodType<string, unknown> =>
  z
    .string({ error: message })
    .trim()
    .pipe(z.guid({ error: message }));

const PUBLIC_ID_RE = /^[1-9A-HJ-NP-Za-km-z]{12}$/u;

/**
 * A record's public ID, as a hidden form field carries it: twelve Base58
 * characters, as `server/internal/publicid` generates them. The Action builds
 * the path it redirects to from this value, so any other value is refused with
 * `message`.
 */
export const requiredPublicId = (
  message?: string
): z.ZodType<string, unknown> =>
  z.string({ error: message }).trim().regex(PUBLIC_ID_RE, { error: message });

export const optionalTrimmedString = (
  maxLength = 255,
  message?: string
): z.ZodType<string, unknown> =>
  z.preprocess(
    (value) => {
      if (!isFormText(value)) {
        return "";
      }

      return value.trim();
    },
    z.string().max(maxLength, message)
  );

/**
 * A calendar day (`YYYY-MM-DD`), as `<input type="date">` posts it. One that
 * is not on the calendar is refused with `message`, as a blank one is.
 */
export const requiredPlainDate = (
  message: string
): z.ZodType<string, unknown> =>
  requiredTrimmedString(message).refine(
    (value) => plainDateOrNull(value) !== null,
    message
  );

/**
 * {@link requiredPlainDate} for a field that may be left blank, which reads as
 * an empty string.
 */
export const optionalPlainDate = (
  message: string
): z.ZodType<string, unknown> =>
  optionalTrimmedString(undefined, message).refine(
    (value) => value === "" || plainDateOrNull(value) !== null,
    message
  );

/**
 * Empty / missing becomes `0`. Existing number inputs treat a blank field
 * as zero rather than as an error. A fraction is refused rather than
 * truncated, since a truncated value is one nobody typed. Every value read
 * this way is sent in an `int32` field, so one past {@link MAX_INT32} is
 * refused here: the client cannot encode it, and the Action would fail
 * instead of saying why.
 */
export const nonNegativeIntFormSchema = (
  message: string
): z.ZodType<number, unknown> =>
  z.preprocess(
    (value) => {
      const raw = isFormText(value) ? value.trim() : "";

      if (raw === "") {
        return 0;
      }

      return INTEGER_RE.test(raw) ? Number(raw) : undefined;
    },
    z
      .number({ error: message })
      .int(message)
      .min(0, message)
      .max(MAX_INT32, message)
  );

/**
 * A required whole number within `[min, max]`. Unlike
 * {@link nonNegativeIntFormSchema}, a blank or out-of-range value is an error
 * rather than a default or a clamp. `maxMessage` words a value above `max`.
 */
export const boundedIntFormSchema = (
  message: string,
  options: { max: number; maxMessage?: string; min: number }
): z.ZodType<number, unknown> =>
  z.preprocess(
    (value) => {
      const raw = isFormText(value) ? value.trim() : "";

      return INTEGER_RE.test(raw) ? Number(raw) : undefined;
    },
    z
      .number({ error: message })
      .int(message)
      .min(options.min, message)
      .max(options.max, options.maxMessage ?? message)
  );

/**
 * The same bound, for a control the form may not have submitted at all — a
 * disabled one, on a screen where absent means "follow the stored default".
 */
export const optionalBoundedIntFormSchema = (
  message: string,
  options: { max: number; maxMessage?: string; min: number }
): z.ZodType<number | undefined, unknown> =>
  z.preprocess(
    (value) => {
      const raw = isFormText(value) ? value.trim() : "";

      return raw === "" ? undefined : raw;
    },
    z.optional(boundedIntFormSchema(message, options))
  );

const PAGE_NUMBER_RE = /^\d+$/u;

/** The largest page an `int32` index can name. */
const MAX_SPREAD_START_PAGE = 2 ** 31;

/**
 * The page spreads start at, posted as the page number an operator counts in
 * and parsed to the zero-based index the API stores. Unlike
 * {@link nonNegativeIntFormSchema} a blank field is an error: a save that read
 * it as a value would move the series' spreads.
 */
export const spreadStartPageFormSchema = (
  message: string
): z.ZodType<number, unknown> =>
  z.preprocess(
    (value) => {
      const raw = isFormText(value) ? value.trim() : "";

      return PAGE_NUMBER_RE.test(raw) ? Number(raw) : undefined;
    },
    z
      .number({ error: message })
      .int(message)
      .min(1, message)
      .max(MAX_SPREAD_START_PAGE, message)
      .transform((page) => page - 1)
  );

/** Checkbox that posts `"on"` when checked and is absent otherwise. */
export const checkboxOnFormSchema = z.preprocess(
  (value) => value === "on",
  z.boolean()
);

/** Hidden / flag field that posts `"1"` when set. */
export const flagOneFormSchema = z.preprocess(
  (value) => value === "1",
  z.boolean()
);

/**
 * The rectangle a crop control posts beside its image. An absent or empty
 * field is no rectangle at all, which leaves the cut in the centre of the
 * upload. Anything else has to be a whole rectangle: a half-written one would
 * cut somewhere the editor never framed, and saying so is more use than
 * silently re-centring.
 */
export const optionalCropRectFormSchema = (
  message: string
): z.ZodType<CropRect | undefined, unknown> =>
  z.preprocess(
    (value) => (isFormText(value) ? value : ""),
    z.string().refine(isCropRectField, message).transform(parseCropRect)
  );

export const optionalFileFormSchema = z.custom<File | undefined>(
  (value) => value === undefined || value instanceof File
);

export interface ImageFileFormSchemaOptions {
  contentTypes: ReadonlySet<string>;
  maxBytes: number;
  messages: { required: string; tooLarge: string; unsupportedType: string };
}

/**
 * One uploaded image, held to a size and a set of content types before the
 * Action reads it. The API re-checks both and stays the authority; checking
 * here keeps a file it would refuse from being read into memory and shipped
 * over the RPC first, since the `accept` attribute constrains the file picker,
 * not a request someone posts directly. `.optional()` lets the field be left
 * empty.
 */
export const imageFileFormSchema = ({
  contentTypes,
  maxBytes,
  messages,
}: ImageFileFormSchemaOptions): z.ZodType<File, unknown> =>
  z
    .custom<File>((value) => value instanceof File, {
      error: messages.required,
    })
    .refine((file) => file.size <= maxBytes, { error: messages.tooLarge })
    .refine((file) => contentTypes.has(imageContentType(file)), {
      error: messages.unsupportedType,
    });

export const fileListFormSchema = z.array(z.instanceof(File));

export const trimmedStringListFormSchema = z
  .array(z.string())
  .transform((values) =>
    values.flatMap((value) => {
      const trimmed = value.trim();

      return trimmed.length > 0 ? [trimmed] : [];
    })
  );

/** Hidden JSON array of strings (reorder payloads). Invalid JSON becomes []. */
export const jsonStringArrayFormSchema = z.preprocess((value): string[] => {
  if (!isFormText(value) || value.trim() === "") {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(value);

    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}, z.array(z.string()));

/**
 * {@link requiredRecordId} for a field that may be left blank, which reads as
 * an empty string.
 */
export const optionalRecordId = (
  message?: string
): z.ZodType<string, unknown> =>
  z.preprocess(
    (value) => (isFormText(value) ? value.trim() : ""),
    z.union([z.literal(""), z.guid({ error: message })])
  );

/** Record IDs posted under one repeated field name, blanks dropped. */
export const recordIdListFormSchema = trimmedStringListFormSchema.pipe(
  z.array(z.guid())
);

/**
 * A JSON array of record IDs, as a reorder form posts it. An entry that is not
 * a UUID refuses the whole list rather than reaching the API; `guid` checks
 * the shape only, as `requiredRecordId` does.
 */
export const jsonRecordIdArrayFormSchema = jsonStringArrayFormSchema.pipe(
  z.array(z.guid())
);

/**
 * A credit's share inside a posted credit list, already in basis points.
 * Required rather than defaulted: the list replaces every credit, and a
 * missing share read as 0 would stop paying the person without anyone
 * choosing to.
 */
const creditShareBpsSchema = (message: string) =>
  z
    .number({ error: message })
    .int(message)
    .min(0, message)
    .max(MAX_CREDIT_SHARE_BPS, message);

/**
 * The credit list, as the form posts it: one hidden JSON field holding the
 * whole list. The pair of ids is the identity of a credit, and two repeated
 * fields would arrive as two lists to zip back together — an entry missing from
 * either one would shift every credit after it onto somebody else's role.
 *
 * A payload that is not that list fails the save rather than being compacted
 * into the part that parsed, because the request replaces every credit the
 * series or the episode holds: dropping a row here would un-credit the person
 * in it.
 */
export const creatorCreditListFormSchema = (
  message: string
): z.ZodType<SeriesCreatorCredit[], unknown> =>
  z.preprocess(
    (value) => {
      if (!isFormText(value) || value.trim() === "") {
        return [];
      }

      try {
        return JSON.parse(value);
      } catch {
        return null;
      }
    },
    z.array(
      z.object({
        creatorId: requiredRecordId(message),
        roleId: requiredRecordId(message),
        shareBps: creditShareBpsSchema(message),
      }),
      { error: message }
    )
  );

/** A scheme an absolute URL field may take. */
export type UrlScheme = "http" | "https";

/**
 * Whether `value` is an absolute URL in one of `schemes` with a host. It reads
 * the text as written, as the API does: `URL` alone would accept `https:/host`
 * by repairing it into an address the API then refuses. Whitespace and control
 * characters are refused, because a browser drops or rewrites them, and so is
 * user info: `https://shop.example@evil.example/` reads as one host and opens
 * another.
 */
const isAbsoluteUrl = (
  value: string,
  schemes: readonly UrlScheme[]
): boolean => {
  if (/[\s\p{Cc}]/u.test(value)) {
    return false;
  }

  if (!schemes.some((scheme) => value.startsWith(`${scheme}://`))) {
    return false;
  }

  if (!URL.canParse(value)) {
    return false;
  }

  const { host, password, username } = new URL(value);

  return host !== "" && username === "" && password === "";
};

/**
 * Whether `value` is a link the tenant's site can open: a path on that site,
 * or an absolute http(s) URL. A path has to stay on the site once a browser
 * reads it, so `//host`, `/\host`, and a path holding a tab or a line break
 * are refused, and so is a backslash anywhere before the query, as the API
 * refuses them.
 */
export const isSiteLink = (value: string): boolean =>
  isSameOriginPath(value) || isAbsoluteUrl(value, ["https", "http"]);

/** A link the site can open, as `isSiteLink` reads it, or empty. */
export const optionalSiteLinkFormSchema = (
  message: string,
  maxLength = 2048
): z.ZodType<string, unknown> =>
  optionalTrimmedString(maxLength, message).refine(
    (value) => value === "" || isSiteLink(value),
    message
  );

/**
 * A link the site can open, as `isSiteLink` reads it. `invalidMessage`
 * answers a link that is filled in but too long or not a link.
 */
export const requiredSiteLinkFormSchema = (
  message: string,
  maxLength = 2048,
  invalidMessage = message
): z.ZodType<string, unknown> =>
  requiredTrimmedString(message, maxLength, invalidMessage).refine(
    isSiteLink,
    invalidMessage
  );

/** An absolute URL in one of `schemes`, as `isAbsoluteUrl` reads it, or empty. */
export const optionalAbsoluteUrlFormSchema = (
  schemes: readonly UrlScheme[],
  message: string,
  maxLength = 2048
): z.ZodType<string, unknown> =>
  optionalTrimmedString(maxLength, message).refine(
    (value) => value === "" || isAbsoluteUrl(value, schemes),
    message
  );
