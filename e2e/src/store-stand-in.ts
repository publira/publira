/** Call the stand-in for a store at `url` with `body`, and answer its answer. */
export const callStore = async <T, Body extends object = object>(
  url: string,
  body: Body
): Promise<T> => {
  const response = await fetch(url, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `the store stand-in refused ${url}: ${response.status} ${await response.text()}`
    );
  }

  // SAFETY: each caller names the JSON the store's emulator answers `url` with.
  return (await response.json()) as T;
};

/** What the storefront answered a notification a store delivered to it. */
export interface StoreDelivery {
  body: string;
  status: number;
}
