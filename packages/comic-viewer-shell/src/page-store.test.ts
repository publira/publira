// @vitest-environment jsdom

import type { ViewerPage } from "@publira/comic-viewer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createPageStore } from "./page-store";
import { stubPageImages } from "./stub-page-images";
import type { FetchedPage, PageRequest } from "./viewer-fetch";

const page: ViewerPage = {
  id: "page-1",
  src: "/page-1",
  srcset: "/page-1?w=480 480w, /page-1?w=720 720w, /page-1?w=1080 1080w",
  title: "Page 1",
};

/** `page` as a read of the episode's pages answers it with the media token `token`. */
const withToken = (token: string): ViewerPage => ({
  ...page,
  src: `/page-1?t=${token}`,
  srcset: `/page-1?t=${token}&w=480 480w, /page-1?t=${token}&w=720 720w`,
});

const puzzle = {
  bleed: 8,
  columns: 1,
  height: 16,
  slots: [0],
  tile: 16,
  width: 16,
};

/** The size of the atlas that `puzzle` describes. */
const ATLAS = { height: 32, width: 32 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A store whose requests the test answers one by one. */
const openStore = (decoded = ATLAS) => {
  const images = stubPageImages(decoded);
  const requests: (PageRequest & PromiseWithResolvers<FetchedPage>)[] = [];

  const store = createPageStore((request) => {
    const answer = Promise.withResolvers<FetchedPage>();
    requests.push({ ...request, ...answer });

    return answer.promise;
  });

  return { requests, store, ...images };
};

const atlas = (): FetchedPage => ({ puzzle, body: new ArrayBuffer(1) });
const whole = (): FetchedPage => ({ body: new ArrayBuffer(1) });

const listener = vi.fn();

const expectStatus = (
  store: ReturnType<typeof openStore>["store"],
  status: string
): Promise<void> =>
  vi.waitFor(() => {
    expect(store.read(page).status).toBe(status);
  });

describe("createPageStore", () => {
  it("holds an atlas as the atlas and how it goes together, and decodes it nowhere else", async () => {
    const { createBitmap, revokeObjectURL, requests, store } = openStore();
    store.subscribe(page, listener);
    store.load(page, 480, false);
    expect(store.read(page).status).toBe("loading");

    requests[0].resolve(atlas());
    await expectStatus(store, "loaded");

    expect(store.read(page).image).toMatchObject({
      kind: "atlas",
      url: "blob:1",
      puzzle,
    });
    expect(createBitmap).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it("holds a page delivered whole as pixels, and gives it no URL", async () => {
    const { requests, store } = openStore();
    store.subscribe(page, listener);
    store.load(page, 480, false);
    requests[0].resolve(whole());
    await expectStatus(store, "loaded");

    expect(store.read(page).image?.kind).toBe("whole");
    expect(store.read(page).image).not.toHaveProperty("url");
  });

  it("fails a page whose atlas is not of the size its layout gives", async () => {
    const { revokeObjectURL, requests, store } = openStore({
      height: 48,
      width: 32,
    });

    store.subscribe(page, listener);
    store.load(page, 480, false);
    requests[0].resolve(atlas());
    await expectStatus(store, "error");

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:1");
  });

  it("asks for a failed page again only when the reader says so", async () => {
    const { requests, store } = openStore();
    store.subscribe(page, listener);
    store.load(page, 480, false);
    requests[0].reject(new Error("offline"));
    await expectStatus(store, "error");

    store.load(page, 480, false);
    expect(requests).toHaveLength(1);

    store.retry(page);
    expect(store.read(page).status).toBe("loading");
    requests[1].resolve(atlas());
    await expectStatus(store, "loaded");

    store.retry(page);
    expect(requests).toHaveLength(2);
  });

  it("keeps the page on screen until a wider rendition of it has arrived, and then lets go of it", async () => {
    const { revokeObjectURL, requests, store } = openStore();
    store.subscribe(page, listener);
    store.load(page, 480, false);
    requests[0].resolve(atlas());
    await expectStatus(store, "loaded");

    store.load(page, 700, false);
    expect(requests[1].url).toBe("/page-1?w=720");
    expect(store.read(page).image).toMatchObject({ url: "blob:1" });

    requests[1].resolve(atlas());
    await vi.waitFor(() => {
      expect(store.read(page).image).toMatchObject({ url: "blob:2" });
    });
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:1");

    // A page drawn narrower again is drawn from what there is of it.
    store.load(page, 300, false);
    expect(requests).toHaveLength(2);
  });

  it("keeps a page whose URL comes with a new media token, and asks for one that failed again at it", async () => {
    const { requests, store } = openStore();
    store.subscribe(withToken("a"), listener);
    store.load(withToken("a"), 480, false);
    requests[0].reject(new Error("expired"));
    await vi.waitFor(() => {
      expect(store.read(withToken("a")).status).toBe("error");
    });

    store.load(withToken("b"), 480, false);
    expect(requests[1].url).toBe("/page-1?t=b&w=480");
    requests[1].resolve(atlas());
    await vi.waitFor(() => {
      expect(store.read(withToken("b")).status).toBe("loaded");
    });

    store.load(withToken("c"), 480, false);
    expect(store.read(withToken("c")).image).toMatchObject({ url: "blob:1" });
    expect(requests).toHaveLength(2);

    store.load(withToken("c"), 720, false);
    expect(requests[2].url).toBe("/page-1?t=c&w=720");
  });

  it("keeps the page on screen when a wider rendition of it fails", async () => {
    const { closeBitmap, requests, store } = openStore();
    store.subscribe(page, listener);
    store.load(page, 480, false);
    requests[0].resolve(whole());
    await expectStatus(store, "loaded");

    store.load(page, 700, false);
    requests[1].reject(new Error("offline"));
    await Promise.allSettled([requests[1].promise]);

    expect(store.read(page).status).toBe("loaded");
    expect(closeBitmap).not.toHaveBeenCalled();
  });

  it("gives up the request a wider one takes the place of, and its answer", async () => {
    const { revokeObjectURL, requests, store } = openStore();
    store.subscribe(page, listener);
    store.load(page, 480, false);
    store.load(page, 1000, false);
    expect(requests[0].signal.aborted).toBe(true);

    requests[1].resolve(atlas());
    await expectStatus(store, "loaded");
    requests[0].resolve(atlas());
    await vi.waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:2");
    });
    expect(store.read(page).image).toMatchObject({ url: "blob:1" });
  });

  it("asks for a page that is not on screen behind the ones that are", () => {
    const { requests, store } = openStore();
    store.load(page, 480, true);
    store.load({ ...page, id: "page-2" }, 480, false);

    expect(requests.map(({ priority }) => priority)).toEqual(["low", "auto"]);
  });

  it("keeps a page that moves in the rail, and lets go of one that leaves it", async () => {
    const { revokeObjectURL, requests, store } = openStore();
    const leave = store.subscribe(page, listener);
    store.load(page, 480, false);
    requests[0].resolve(atlas());
    await expectStatus(store, "loaded");

    leave();
    const leaveAgain = store.subscribe(page, listener);
    await Promise.resolve();
    expect(store.read(page).status).toBe("loaded");

    leaveAgain();
    await Promise.resolve();
    expect(store.read(page).status).toBe("idle");
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:1");
  });

  it("stops loading a page that leaves the rail", async () => {
    const { requests, store } = openStore();
    const leave = store.subscribe(page, listener);
    store.load(page, 480, true);

    leave();
    await Promise.resolve();

    expect(requests[0].signal.aborted).toBe(true);
  });
});
