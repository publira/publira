"use client";

import { useEffect } from "react";
import type { ReactNode } from "react";

import {
  markUntaggedPageShown,
  useGoogleTagDocument,
} from "#lib/google-tag-document";

import { ReloadDocument } from "./reload-document";

/**
 * Wraps the layout of pages `loadsGoogleTagOn` leaves out, so that they never
 * share a document with the tenant's Google tag.
 *
 * Reached by a client navigation from a page that started the tag, the page
 * is loaded again as a new document instead, and nothing of it is rendered
 * into the one the tag runs in. Otherwise the page is rendered, and the
 * document is marked as having held it: `GoogleTagLoader` then starts the tag
 * on the next page only in a new document, since the page left behind stays
 * in this one, hidden, with what was typed into it.
 *
 * Every page under a layout that renders this has to be one
 * `loadsGoogleTagOn` leaves out, and every such page has to be under one;
 * `untagged-page.test.tsx` checks both against the routes.
 */
export const UntaggedPage = ({ children }: { children: ReactNode }) => {
  const { tagStarted } = useGoogleTagDocument();

  useEffect(markUntaggedPageShown, []);

  return tagStarted ? <ReloadDocument /> : children;
};
