/** Where the contact form lands once the API has accepted the message. */
export const CONTACT_SENT_PATH = "/contact/sent";

/** The query parameter {@link CONTACT_SENT_PATH} reads the reference from. */
export const CONTACT_REFERENCE_PARAM = "reference";

/**
 * {@link CONTACT_SENT_PATH}, locale-less, with the reference it shows the
 * reader. `reference` is empty when the server gave none.
 */
export const contactSentPath = (reference: string): string =>
  reference
    ? `${CONTACT_SENT_PATH}?${new URLSearchParams({ [CONTACT_REFERENCE_PARAM]: reference }).toString()}`
    : CONTACT_SENT_PATH;
