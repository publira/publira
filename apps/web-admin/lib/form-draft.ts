/**
 * Unsaved edits kept in the browser's `localStorage`, so that an operator who
 * reloads or leaves a screen finds what they had typed when they come back.
 *
 * A draft is never sent anywhere: only the form it belongs to reads it, and
 * the operator still has to submit that form for it to reach the API.
 */

const KEY_PREFIX = "publira:web-admin:draft:";

/**
 * The storage key of one form's draft. Every part that tells two drafts apart
 * is in it — the operator, the tenant, the record — so a draft is offered back
 * only to the operator who wrote it, on the record they wrote it for, even when
 * several operators or tenants share one browser profile.
 */
export const formDraftKey = (form: string, ...scope: readonly string[]) =>
  `${KEY_PREFIX}${[form, ...scope].map(encodeURIComponent).join(":")}`;

const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) {
    listener();
  }
};

/**
 * Calls `listener` whenever a draft changes, in this tab or another one; the
 * `storage` event alone reports only the other tabs' writes.
 */
export const subscribeFormDrafts = (listener: () => void): (() => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);

  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

/**
 * The draft stored under `key`, or `null` when there is none or the browser
 * refuses `localStorage`, as some do in a private window.
 */
export const readFormDraft = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

/**
 * Stores `value` under `key`, answering whether it was stored: a browser that
 * refuses `localStorage`, or one whose quota is spent, keeps nothing, and the
 * form then has to warn before the edit is lost.
 */
export const writeFormDraft = (key: string, value: string): boolean => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    return false;
  }

  notify();

  return true;
};

export const removeFormDraft = (key: string): void => {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // A browser that refuses localStorage holds no draft to remove.
    return;
  }

  notify();
};
