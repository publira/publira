import { parseInstant } from "@publira/utils";
import { z } from "zod";

import { isHttpUrl } from "../http-url";
import { emailMessage } from "../messages";
import type { Messages } from "../messages";
import { hasNoLineBreaks } from "../single-line";

/**
 * How many characters `value` holds as the server counts them: code points,
 * which is what PostgreSQL's `length` and Go's rune count measure. Zod's own
 * `max` counts UTF-16 code units instead, so a text of emoji the server stored
 * within its limit would be refused here, and its mail never rendered.
 */
const withinCharacters = (name: string, max: number) =>
  [
    (value: string) => [...value].length <= max,
    { error: `${name} must be at most ${max} characters` },
  ] as const;

/**
 * The field builders every template's `data` schema is assembled from. Each one
 * takes the variable name so the message names the field the sender got wrong,
 * which is all a sender sees when `resolveEmail` answers `invalid_data`.
 */

/** A moment the mail displays, formatted in the time zone `RenderEmail` is given. */
export const instantField = (name: string): z.ZodString =>
  z
    .string()
    .trim()
    .refine((value) => parseInstant(value) !== null, {
      error: `${name} must be an RFC3339 timestamp`,
    });

/** A link the recipient is asked to open. */
export const httpUrlField = (name: string): z.ZodString =>
  z
    .string()
    .trim()
    .refine(isHttpUrl, { error: `${name} must be an http(s) URL` });

/**
 * An email address the mail talks about. It is displayed rather than used as an
 * envelope address, so the address itself is the sender's to validate; what the
 * template refuses is the CR or LF that would let it break out of a header.
 */
export const emailAddressField = (name: string): z.ZodString =>
  z
    .string()
    .trim()
    .min(1)
    .max(254)
    .refine(hasNoLineBreaks, {
      error: `${name} must not contain CR or LF`,
    });

/**
 * A title from the catalogue or an announcement. The console stores titles with
 * no length limit, and they reach the mail's body rather than a header, so
 * nothing here refuses one the server already stored: a mail whose data is
 * refused goes out as text alone, without its HTML.
 */
export const catalogTitleField = (name: string): z.ZodString =>
  z
    .string()
    .trim()
    .min(1, { error: `${name} is required` });

/**
 * A `catalogTitleField` of something the mail may not be about, such as the
 * volume in the receipt of an episode. It is the empty string then.
 */
export const optionalCatalogTitleField = (
  name: string
): z.ZodUnion<readonly [z.ZodLiteral<"">, z.ZodString]> =>
  z.union([z.literal(""), catalogTitleField(name)]);

/**
 * The episodes a purchase of the rest of a series covered, in the order the
 * mail lists them. A worker of the release before sends none, and the mail then
 * says how many there are alone.
 */
export const seriesBundleEpisodesField = (
  name: string
): z.ZodDefault<
  z.ZodArray<
    z.ZodObject<{ number: z.ZodNumber; title: z.ZodString }, z.core.$strip>
  >
> =>
  z
    .array(
      z.object({
        number: z
          .number()
          .int({ error: `${name} must number each episode by an integer` }),
        title: catalogTitleField(`${name} title`),
      })
    )
    .default([]);

/** A display name the mail is branded with, such as the tenant's. */
export const displayNameField = (name: string): z.ZodString =>
  z
    .string()
    .trim()
    .min(1)
    .refine(...withinCharacters(name, 255))
    .refine(hasNoLineBreaks, {
      error: `${name} must not contain CR or LF`,
    });

/**
 * What a mail to an operator calls the Platform Console. It is the empty string
 * while the platform has given it no name, and the catalogs' own name stands;
 * the previous release's worker sends no such field, which reads the same.
 */
export const consoleNameField = (): z.ZodDefault<z.ZodString> =>
  z
    .string()
    .trim()
    .refine(hasNoLineBreaks, {
      error: "console_name must not contain CR or LF",
    })
    .default("");

/** Who a mail to an operator is from: the console's name, or Publira without one. */
export const platformConsoleBrand = (
  data: { console_name: string },
  messages: Messages
): string => data.console_name || emailMessage(messages, "email.layout.brand");

/**
 * Which side of an address change a confirmation mail is addressed to. Both
 * sides confirm, and the copy differs, so the sender says which one it is
 * rather than the handler picking a template per side.
 */
export const recipientKindField = (): z.ZodEnum<{
  current_email: "current_email";
  new_email: "new_email";
}> => z.enum(["current_email", "new_email"]);

/**
 * Whether the account a mail talks about has had its email address confirmed.
 * The two states have different ways back in — a confirmed account is reached
 * through the reset form, an unconfirmed one only through a new confirmation
 * mail — so the sender says which one it found and the copy follows it.
 */
export const accountStateField = (): z.ZodEnum<{
  confirmed: "confirmed";
  unconfirmed: "unconfirmed";
}> => z.enum(["confirmed", "unconfirmed"]);

/**
 * A short value the mail shows when there is one. It is the empty string rather
 * than an absent key when there is nothing to show, so one template's `data`
 * has the same shape whatever the sender found, and the component decides
 * whether the line appears.
 */
export const optionalSingleLineField = (
  name: string,
  max: number
): z.ZodString =>
  z
    .string()
    .trim()
    .refine(...withinCharacters(name, max))
    .refine(hasNoLineBreaks, {
      error: `${name} must not contain CR or LF`,
    });

/**
 * Text somebody other than the sender wrote, shown as they typed it. Its line
 * breaks are part of what they wrote, so this is the one field that keeps them;
 * it reaches the mail as content rather than as a header, so there is nothing
 * for a CR or LF to break out of.
 */
export const quotedTextField = (name: string, max: number): z.ZodString =>
  z
    .string()
    .trim()
    .min(1, { error: `${name} is required` })
    .refine(...withinCharacters(name, max));

/** A `quotedTextField` the mail may leave out. It is the empty string then. */
export const optionalQuotedTextField = (
  name: string,
  max: number
): z.ZodString =>
  z
    .string()
    .trim()
    .refine(...withinCharacters(name, max));

/**
 * The console role an invitation grants, which the copy names: an invitee is
 * told what they are being asked to become before they accept.
 */
export const tenantRoleField = (): z.ZodEnum<{
  tenant_admin: "tenant_admin";
  tenant_auditor: "tenant_auditor";
  tenant_editor: "tenant_editor";
}> => z.enum(["tenant_admin", "tenant_editor", "tenant_auditor"]);

/**
 * What changed among a tenant console account's second factors, which the
 * notice names so its owner can tell whether they made or asked for the change.
 */
export const adminConsoleMfaChangeField = (): z.ZodEnum<{
  passkey_registered: "passkey_registered";
  passkey_removed: "passkey_removed";
  recovery_codes_regenerated: "recovery_codes_regenerated";
  removed_by_staff: "removed_by_staff";
  totp_disabled: "totp_disabled";
  totp_enabled: "totp_enabled";
}> =>
  z.enum([
    "totp_enabled",
    "totp_disabled",
    "passkey_registered",
    "passkey_removed",
    "recovery_codes_regenerated",
    "removed_by_staff",
  ]);

/** What changed among a Platform Console operator's second factors. */
export const platformConsoleMfaChangeField = (): z.ZodEnum<{
  passkey_registered: "passkey_registered";
  passkey_removed: "passkey_removed";
  recovery_codes_regenerated: "recovery_codes_regenerated";
  totp_disabled: "totp_disabled";
  totp_enabled: "totp_enabled";
}> =>
  z.enum([
    "totp_enabled",
    "totp_disabled",
    "passkey_registered",
    "passkey_removed",
    "recovery_codes_regenerated",
  ]);
