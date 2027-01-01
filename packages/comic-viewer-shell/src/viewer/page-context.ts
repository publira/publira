"use client";

import type { ViewerPage } from "@publira/comic-viewer";
import { createContext, use } from "react";
import type { Context } from "react";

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
