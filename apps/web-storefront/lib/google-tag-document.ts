"use client";

import { useSyncExternalStore } from "react";

/**
 * What this document has held. A script that has run cannot be unloaded, and
 * a page a client navigation leaves stays in the document hidden, its fields
 * and what was typed into them included, so neither ever turns back to false:
 * only a new document starts again from the start.
 */
export interface GoogleTagDocument {
  /** A page `loadsGoogleTagOn` leaves out has been rendered here. */
  untaggedPageShown: boolean;
  /** The tenant's tag has been started here. */
  tagStarted: boolean;
}

const NOTHING_YET: GoogleTagDocument = {
  tagStarted: false,
  untaggedPageShown: false,
};

let current = NOTHING_YET;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

const read = () => current;

/** The server renders a page into no document, so it has held nothing. */
const readOnServer = () => NOTHING_YET;

const mark = (key: keyof GoogleTagDocument) => {
  if (current[key]) {
    return;
  }

  current = { ...current, [key]: true };

  for (const listener of listeners) {
    listener();
  }
};

export const hasGoogleTagStarted = () => current.tagStarted;

export const markTagStarted = () => {
  mark("tagStarted");
};

export const markUntaggedPageShown = () => {
  mark("untaggedPageShown");
};

/** What this document has held, re-read whenever it holds something more. */
export const useGoogleTagDocument = (): GoogleTagDocument =>
  useSyncExternalStore(subscribe, read, readOnServer);
