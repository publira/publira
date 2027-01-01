/**
 * Whether the browser's half of a passkey ceremony ended with the reader
 * closing its prompt. Browsers answer a prompt that timed out with the same
 * `NotAllowedError`, so this holds for that one as well.
 */
export const isPasskeyPromptClosed = (cause: unknown): boolean =>
  cause instanceof Error &&
  (cause.name === "NotAllowedError" || cause.name === "AbortError");
