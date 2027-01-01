import type { ViewerPage } from "@publira/comic-viewer";

import { parseImageUrl } from "./image-url";
import { decodePageImage, releasePageImage } from "./page-image";
import type { PageImage } from "./page-image";
import { pageRenditionUrl } from "./page-renditions";
import { MEDIA_TOKEN_QUERY_PARAM } from "./viewer-fetch";
import type { FetchPage } from "./viewer-fetch";

/** Where a page stands, and what there is of it to draw. */
export interface PageLoad {
  image?: PageImage;
  status: "error" | "idle" | "loaded" | "loading";
}

/** A page nobody has asked for yet. */
export const IDLE_PAGE: PageLoad = { status: "idle" };

interface PageEntry {
  controller?: AbortController;
  listeners: Set<() => void>;
  load: PageLoad;
  /** What the page was last asked for at, whatever came of it. */
  url?: string;
  /** The widest the page has been drawn, in device pixels. */
  width: number;
}

export interface PageStore {
  /**
   * Asks for `page` at the rendition for `width` device pixels. Nothing happens
   * for a page that has been asked for at that width or a wider one, unless it is
   * not there yet and its URL has a new media token.
   * `isAhead` says that the reader does not see the page yet.
   */
  load: (page: ViewerPage, width: number, isAhead: boolean) => void;
  read: (page: ViewerPage) => PageLoad;
  /** Asks again for a page that failed. */
  retry: (page: ViewerPage) => void;
  /** Keeps `page` for as long as something is subscribed to it. */
  subscribe: (page: ViewerPage, listener: () => void) => () => void;
}

/**
 * What `url` is the address of, whatever media token it carries: every read of an
 * episode's pages answers their URLs with a new one.
 */
const withoutMediaToken = (url: string): string => {
  const parsed = parseImageUrl(url);
  parsed?.searchParams.delete(MEDIA_TOKEN_QUERY_PARAM);

  return parsed?.href ?? url;
};

const keyOf = ({ id, src }: ViewerPage): string =>
  `${id} ${withoutMediaToken(src)}`;

/** Whether the page is on screen from the image at `url`, or a fetch of it is on its way. */
const holds = ({ load, url: held }: PageEntry, url: string): boolean =>
  held === url ||
  (load.status === "loaded" &&
    held !== undefined &&
    withoutMediaToken(held) === withoutMediaToken(url));

/**
 * Loads the pages the rail draws and holds them outside of it: the rail mounts a
 * page anew on every turn, and the page is then drawn from what is here rather
 * than fetched and decoded again.
 */
export const createPageStore = (fetchPage: FetchPage): PageStore => {
  const entries = new Map<string, PageEntry>();

  const entryOf = (page: ViewerPage): PageEntry => {
    const key = keyOf(page);
    const existing = entries.get(key);

    if (existing !== undefined) {
      return existing;
    }

    const entry: PageEntry = {
      listeners: new Set(),
      load: IDLE_PAGE,
      width: 0,
    };

    entries.set(key, entry);

    return entry;
  };

  const settle = (entry: PageEntry, load: PageLoad): void => {
    entry.load = load;

    for (const listener of entry.listeners) {
      listener();
    }
  };

  const start = async (
    page: ViewerPage,
    entry: PageEntry,
    url: string,
    isAhead: boolean
  ): Promise<void> => {
    entry.controller?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    entry.controller = controller;
    entry.url = url;

    // A page on screen stays there while a wider rendition of it is fetched.
    if (entry.load.image === undefined) {
      settle(entry, { status: "loading" });
    }

    try {
      const image = await decodePageImage(
        await fetchPage({
          priority: isAhead ? "low" : "auto",
          page,
          signal,
          url,
        })
      );

      if (signal.aborted) {
        releasePageImage(image);

        return;
      }

      const replaced = entry.load.image;
      settle(entry, { status: "loaded", image });

      if (replaced !== undefined) {
        releasePageImage(replaced);
      }
    } catch {
      if (!signal.aborted && entry.load.image === undefined) {
        settle(entry, { status: "error" });
      }
    }
  };

  const evict = (key: string, entry: PageEntry): void => {
    if (entry.listeners.size > 0 || entries.get(key) !== entry) {
      return;
    }

    entries.delete(key);
    entry.controller?.abort();

    if (entry.load.image !== undefined) {
      releasePageImage(entry.load.image);
    }
  };

  return {
    load: (page, width, isAhead) => {
      const entry = entryOf(page);
      entry.width = Math.max(entry.width, width);
      const url = pageRenditionUrl(page, entry.width);

      if (!holds(entry, url)) {
        void start(page, entry, url, isAhead);
      }
    },
    read: (page) => entries.get(keyOf(page))?.load ?? IDLE_PAGE,
    retry: (page) => {
      const entry = entryOf(page);

      if (entry.load.status === "error" && entry.url !== undefined) {
        void start(page, entry, entry.url, false);
      }
    },
    subscribe: (page, listener) => {
      const key = keyOf(page);
      const entry = entryOf(page);
      entry.listeners.add(listener);

      return () => {
        entry.listeners.delete(listener);
        // A turn unmounts a page and mounts it in another place of the rail in
        // one commit, so the page is let go only if nothing took it up in that.
        queueMicrotask(() => {
          evict(key, entry);
        });
      };
    },
  };
};
