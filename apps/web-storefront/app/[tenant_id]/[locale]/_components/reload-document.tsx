"use client";

import { useEffect } from "react";

import { reloadDocument } from "#lib/reload-document";

/**
 * Renders nothing, and loads the current URL again as a new document. The
 * Effect runs after the navigation that rendered it has written the URL to
 * the history, so the URL loaded is the one navigated to.
 */
export const ReloadDocument = () => {
  useEffect(reloadDocument, []);

  return null;
};
