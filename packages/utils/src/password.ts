/**
 * The length a password being set has to have, mirroring `CheckNewPassword` in
 * `server/internal/auth`, so a form can say so before the API refuses it.
 *
 * Only a password being set is held to it. A password typed to sign in or to
 * confirm the one an account already holds is compared as typed: an account
 * given its password before the rule existed still has to be able to prove it.
 */

/**
 * The fewest characters a new password may have, counted as Unicode code
 * points the way the server counts them, so a password in a script outside
 * ASCII meets it with as many characters as one in ASCII.
 */
export const PASSWORD_MIN_LENGTH = 8;

/**
 * The most UTF-8 bytes a new password may have: bcrypt hashes no more, and the
 * server refuses a longer one rather than ignoring the rest.
 */
export const PASSWORD_MAX_BYTES = 72;

const encoder = new TextEncoder();

/** Whether `password` has fewer than {@link PASSWORD_MIN_LENGTH} code points. */
export const isPasswordTooShort = (password: string): boolean =>
  [...password].length < PASSWORD_MIN_LENGTH;

/** Whether `password` takes more than {@link PASSWORD_MAX_BYTES} UTF-8 bytes. */
export const isPasswordTooLong = (password: string): boolean =>
  encoder.encode(password).length > PASSWORD_MAX_BYTES;
