import type * as ActionForm from "@publira/ui-components/action-form";

/**
 * What a form that creates a credential gets back: on success, the value the
 * server answered this once, which the form shows until it is submitted again.
 * Nothing stores it, so reloading the page is what takes it off the screen.
 */
export type IssuedSecretFormState =
  | (ActionForm.Result & ({ ok: true; secret: string } | { ok: false }))
  | null;
