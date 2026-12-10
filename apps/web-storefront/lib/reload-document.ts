/**
 * Loads the current URL again as a new document, which keeps nothing the one
 * it replaces had started or rendered.
 */
export const reloadDocument = (): void => {
  window.location.reload();
};
