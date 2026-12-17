"use client";

import { createContext, use, useId, useMemo } from "react";
import type { ReactNode } from "react";

interface RateLimitIds {
  scope: string;
  title: string;
}

const RateLimitContext = createContext<RateLimitIds | null>(null);

const useRateLimitIds = (part: string): RateLimitIds => {
  const ids = use(RateLimitContext);

  if (!ids) {
    throw new Error(`RateLimit.${part} has to be inside RateLimit.Root.`);
  }

  return ids;
};

/** The rows of one group, divided by a rule. */
export const RateLimitList = ({ children }: { children: ReactNode }) => (
  <div className="grid divide-y divide-border">{children}</div>
);

/**
 * One operation and the counts it is limited to. The row is a fieldset named
 * by its title and described by its scope, so each count's own label only has
 * to name its window. The title is not a `<legend>`, which a browser draws
 * above the fieldset's grid rather than in a cell of it.
 *
 * Below `md` the title sits above the counts, two to a line; from `md` on, the
 * title and the counts share a line, so a short and a daily count read as one
 * limit.
 */
export const RateLimitRoot = ({ children }: { children: ReactNode }) => {
  const id = useId();

  const ids = useMemo(
    () => ({ scope: `${id}-scope`, title: `${id}-title` }),
    [id]
  );

  return (
    <RateLimitContext value={ids}>
      <fieldset
        aria-describedby={ids.scope}
        aria-labelledby={ids.title}
        className="grid grid-cols-2 gap-x-4 gap-y-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]"
      >
        {children}
      </fieldset>
    </RateLimitContext>
  );
};

export const RateLimitHeading = ({ children }: { children: ReactNode }) => (
  <div className="col-span-2 grid content-start gap-1 md:col-span-1">
    {children}
  </div>
);

export const RateLimitTitle = ({ children }: { children: ReactNode }) => (
  <span
    className="text-sm font-medium text-foreground"
    id={useRateLimitIds("Title").title}
  >
    {children}
  </span>
);

/** Who or what the operation is counted for: a reader, a client address, a key. */
export const RateLimitScope = ({ children }: { children: ReactNode }) => (
  <span
    className="text-xs text-muted-foreground"
    id={useRateLimitIds("Scope").scope}
  >
    {children}
  </span>
);

export {
  RateLimitHeading as Heading,
  RateLimitList as List,
  RateLimitRoot as Root,
  RateLimitScope as Scope,
  RateLimitTitle as Title,
};
