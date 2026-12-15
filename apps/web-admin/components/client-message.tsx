"use client";

/**
 * The accessor a Client Component resolves its copy through, bound to the
 * catalog `AdminLocaleProvider` carries and the locale it carries beside it.
 *
 * Missing the provider is a wiring bug rather than a case to fall back from —
 * a component rendered outside one has no locale to answer in.
 */
export { ClientMessage, useClientMessages } from "./admin-locale-context";
