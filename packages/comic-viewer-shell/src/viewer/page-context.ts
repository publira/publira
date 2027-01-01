"use client";

import type { ViewerPage } from "@publira/comic-viewer";
import { createContext, use, useCallback, useSyncExternalStore } from "react";
import type { Context } from "react";

import { IDLE_PAGE } from "../page-store";
import type { PageLoad, PageStore } from "../page-store";

/** The store of the viewer, which its root creates. */
export const PageStoreContext: Context<PageStore | null> =
  createContext<PageStore | null>(null);

export const usePageStore = (): PageStore => {
  const store = use(PageStoreContext);

  if (store === null) {
    throw new Error("Viewer.Rail must be rendered inside Viewer.Root");
  }

  return store;
};

const readOnServer = (): PageLoad => IDLE_PAGE;

/** Where `page` stands in `store`, which keeps it while the caller is mounted. */
export const usePageLoad = (store: PageStore, page: ViewerPage): PageLoad => {
  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(page, onStoreChange),
    [page, store]
  );

  const read = useCallback(() => store.read(page), [page, store]);

  return useSyncExternalStore(subscribe, read, readOnServer);
};

export interface PageState {
  load: PageLoad;
  page: ViewerPage;
}

/** The page the template is rendered for. */
export const PageStateContext: Context<PageState | null> =
  createContext<PageState | null>(null);

export const usePageState = (): PageState => {
  const state = use(PageStateContext);

  if (state === null) {
    throw new Error("Viewer.Page must be rendered inside Viewer.Rail");
  }

  return state;
};
