import { createElement, Fragment, isValidElement } from "react";
import type { ReactNode } from "react";

import { SectionErrorBoundary } from "#components/section-error-boundary";

/** The props this walk reads: a boundary's `title`, and every `children`. */
interface ElementProps {
  children?: ReactNode;
  title?: ReactNode;
}

type AsyncComponent = (props: ElementProps) => Promise<ReactNode>;

const isAsyncComponent = (type: unknown): type is AsyncComponent =>
  typeof type === "function" && type.constructor.name === "AsyncFunction";

/**
 * Awaits every async Server Component in `node`, for a test to render what a
 * page shows once its reads have settled.
 *
 * A throw is caught where the page catches it: by the nearest
 * {@link SectionErrorBoundary} above it, which stands its `title` in for the
 * section as an alert. A throw with no boundary above it rejects, which is the
 * route's `error.tsx` replacing the whole page.
 *
 * Only async components are called here. A synchronous one stays an element
 * for the test renderer, with its `children` resolved, because a Client
 * Component cannot be called outside a render.
 */
export const resolveServerTree = async (
  node: ReactNode
): Promise<ReactNode> => {
  if (Array.isArray(node)) {
    const children = await Promise.all(
      node.map((child: ReactNode) => resolveServerTree(child))
    );

    // Spread rather than passed as an array, so the children stay the static
    // list the page wrote instead of a list that asks for keys.
    return createElement(Fragment, null, ...children);
  }

  if (!isValidElement<ElementProps>(node)) {
    return node;
  }

  if (node.type === SectionErrorBoundary) {
    try {
      return await resolveServerTree(node.props.children);
    } catch {
      return (
        <div role="alert">{await resolveServerTree(node.props.title)}</div>
      );
    }
  }

  if (isAsyncComponent(node.type)) {
    return resolveServerTree(await node.type(node.props));
  }

  if (node.props.children === undefined) {
    return node;
  }

  return createElement(
    node.type,
    node.key === null ? node.props : { ...node.props, key: node.key },
    await resolveServerTree(node.props.children)
  );
};
