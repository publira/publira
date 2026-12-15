import { cn } from "@publira/utils";
import type { ComponentPropsWithoutRef, JSX, ReactNode } from "react";

type DivProps = ComponentPropsWithoutRef<"div">;

/**
 * The failure state of one section of a page: the section is gone, the rest of
 * the page is not.
 *
 * Composed rather than prop-driven, so every piece of copy is written on the
 * element that carries it and can stream from the caller's catalog behind its
 * own `<Suspense>`.
 *
 * ```tsx
 * <SectionError.Root>
 *   <SectionError.Heading>
 *     <SectionError.Title>Could not display the operators</SectionError.Title>
 *     <SectionError.Description>Try again in a moment.</SectionError.Description>
 *   </SectionError.Heading>
 *   <SectionError.Actions>
 *     <SectionErrorCatch.Retry>Try again</SectionErrorCatch.Retry>
 *   </SectionError.Actions>
 *   <SectionErrorCatch.Digest>Error ID:</SectionErrorCatch.Digest>
 * </SectionError.Root>
 * ```
 */
export const SectionError = ({
  className,
  ...props
}: DivProps): JSX.Element => (
  <div
    {...props}
    className={cn(
      "grid gap-3 border border-destructive/40 bg-destructive/10 p-6",
      className
    )}
    role="alert"
  />
);

export const SectionErrorHeading = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <div className="grid gap-1">{children}</div>;

/** Names the section that is missing: "Could not display the recommendations". */
export const SectionErrorTitle = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <p className="text-base font-medium text-destructive">{children}</p>
);

/**
 * Why the section is missing, in the reader's terms. An error boundary renders
 * fixed copy; a screen holding a classified RPC failure renders the message
 * `rpcErrorMessage` produced for it.
 */
export const SectionErrorDescription = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <p className="text-sm text-muted-foreground">{children}</p>;

/** Recovery affordance — a retry button from an error boundary, a link out. */
export const SectionErrorActions = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <div className="flex flex-wrap gap-3">{children}</div>;

/**
 * The paragraph that carries the digest. `SectionErrorDigest` composes it with
 * the identifier the boundary caught; nothing else renders one.
 */
export const SectionErrorDigestLine = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <p className="text-xs text-muted-foreground">{children}</p>;

/**
 * `error.digest` from the boundary that caught the failure. Server Component
 * errors are stripped of their message before they reach the client, so the
 * digest is the only handle a reader can quote to match the server log.
 */
export const SectionErrorDigestValue = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <code className="font-mono">{children}</code>;
