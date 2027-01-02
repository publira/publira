import type { ReactNode } from "react";
import { prerender } from "react-dom/static";

/**
 * Put a tree that holds async Server Components in the document for a test,
 * with every `<Suspense>` resolved. React's server renderer awaits them, which
 * the client one Testing Library renders with does not support.
 */
export const renderServerTree = async (tree: ReactNode): Promise<void> => {
  const { prelude } = await prerender(tree);

  const html = await new Response(prelude).text();
  const { body } = new DOMParser().parseFromString(html, "text/html");

  document.body.replaceChildren(...body.childNodes);
};
