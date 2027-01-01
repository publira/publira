/** `url`, which may be relative to the host the page is on, or `undefined` for none. */
export const parseImageUrl = (url: string): URL | undefined => {
  try {
    return new URL(url, globalThis.location?.href ?? "http://localhost");
  } catch {
    return undefined;
  }
};
