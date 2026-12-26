import { z } from "zod";

/**
 * A record's public ID: twelve Base58 characters, as
 * `server/internal/publicid` generates them. The shape alone is checked here;
 * whether an ID names a record of this tenant is the API's answer.
 */
export const publicIdSchema = z
  .string()
  .trim()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{12}$/u);
