import { render } from "@testing-library/react";
import { createElement, isValidElement } from "react";
import type { JSXElementConstructor, ReactElement, ReactNode } from "react";

/** Any other value, such as a handler, is not an element and passes through. */
type NodeProps = Record<string, ReactNode>;

type AsyncComponent = (props: NodeProps) => Promise<ReactNode>;

const isAsyncComponent = (
  type: ReactElement<NodeProps>["type"]
): type is AsyncComponent & JSXElementConstructor<NodeProps> =>
  typeof type === "function" && type.constructor.name === "AsyncFunction";

const Rethrow = ({ error }: { error: Error }): ReactNode => {
  throw error;
};

const resolveNode = async (node: ReactNode): Promise<ReactNode> => {
  if (Array.isArray(node)) {
    return Promise.all(node.map(resolveNode));
  }

  if (!isValidElement<NodeProps>(node)) {
    return node;
  }

  if (isAsyncComponent(node.type)) {
    try {
      return await resolveNode(await node.type(node.props));
    } catch (error) {
      return (
        <Rethrow
          error={
            error instanceof Error
              ? error
              : new Error("The component threw no Error.", { cause: error })
          }
        />
      );
    }
  }

  const props = Object.fromEntries(
    await Promise.all(
      Object.entries(node.props).map(
        async ([name, prop]) => [name, await resolveNode(prop)] as const
      )
    )
  );

  // Spread, so that static children are not taken for a list missing its keys.
  return createElement(
    node.type,
    { ...props, key: node.key },
    ...(Array.isArray(props.children) ? props.children : [])
  );
};

/**
 * Renders a page the way the browser does once the server has answered: every
 * async component in the tree is already what it resolved to, and one that
 * failed throws where it stood, so an error boundary around it catches it.
 * `renderServerComponent` stops short of that, at the `<Suspense>` fallback the
 * server leaves for a failed section.
 *
 * Only the async components the tree itself holds are resolved. One that a
 * synchronous component renders, such as `<Message>` in
 * `SectionErrorBoundary`, has to be mocked.
 */
export const renderResolvedServerComponent = async (page: ReactNode) =>
  render(await resolveNode(page));
