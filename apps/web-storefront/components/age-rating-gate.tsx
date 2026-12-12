"use client";

import { Button, LinkButton } from "@publira/ui-components/button";
import * as EmptyState from "@publira/ui-components/empty-state";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

import { ClientMessage } from "#components/client-message";
import { LocaleLink } from "#components/locale-link";
import type { RestrictedAgeRating } from "#lib/age-rating";
import { confirmAgeRatingAction } from "#lib/confirm-age-rating-action";

const AgeRatingGateContext = createContext<RestrictedAgeRating | null>(null);

const useAgeRatingGateRating = (): RestrictedAgeRating => {
  const rating = useContext(AgeRatingGateContext);

  if (!rating) {
    throw new Error(
      "AgeRatingGate slots must be rendered inside an AgeRatingGate."
    );
  }

  return rating;
};

/**
 * The interstitial a rated series, episode, or chart renders in place of its
 * body until this browser confirms the rating: why the page is closed, and the
 * two ways out.
 *
 * The page decides on the server, with `ageRatingLeftToConfirm`, and renders
 * either this or the body, never both. A reader who has not confirmed is
 * therefore sent neither the body's markup nor its RSC payload. `Confirm`
 * stores the confirmation in a cookie and re-renders the route, which is
 * where the body is first rendered for them. The confirmation is still a
 * self-declaration: what a reader must not have, such as an episode's pages
 * under the tenant's own age rule, the server refuses on its own.
 *
 * ```tsx
 * <AgeRatingGate.Root rating={…}>
 *   <AgeRatingGate.Heading>
 *     <AgeRatingGate.Title>…</AgeRatingGate.Title>
 *     <AgeRatingGate.Description />
 *   </AgeRatingGate.Heading>
 *   <AgeRatingGate.Actions>
 *     <AgeRatingGate.Confirm />
 *     <AgeRatingGate.Back href="/">…</AgeRatingGate.Back>
 *   </AgeRatingGate.Actions>
 * </AgeRatingGate.Root>
 * ```
 */
const AgeRatingGate = ({
  children,
  rating,
}: {
  /** `AgeRatingGate.Heading` and `AgeRatingGate.Actions`. */
  children: ReactNode;
  /** The rating the reader is asked to confirm. */
  rating: RestrictedAgeRating;
}) => (
  <AgeRatingGateContext value={rating}>
    <div className="mx-auto grid max-w-6xl px-6 py-10">
      <EmptyState.Root>{children}</EmptyState.Root>
    </div>
  </AgeRatingGateContext>
);

const AgeRatingGateHeading = ({ children }: { children: ReactNode }) => (
  <EmptyState.Heading>{children}</EmptyState.Heading>
);

const AgeRatingGateTitle = ({ children }: { children: ReactNode }) => (
  <EmptyState.Title>{children}</EmptyState.Title>
);

/**
 * What confirming asserts, worded for the gate's rating. A gate standing in
 * front of something other than a series says it in `children`.
 */
const AgeRatingGateDescription = ({ children }: { children?: ReactNode }) => {
  const rating = useAgeRatingGateRating();

  return (
    <EmptyState.Description>
      {children ?? <SeriesAgeGateDescription rating={rating} />}
    </EmptyState.Description>
  );
};

const SeriesAgeGateDescription = ({
  rating,
}: {
  rating: RestrictedAgeRating;
}) => {
  switch (rating) {
    case "r18": {
      return (
        <ClientMessage message="storefront.series.age_gate.r18_description" />
      );
    }

    case "unknown": {
      return (
        <ClientMessage message="storefront.series.age_gate.unknown_description" />
      );
    }

    default: {
      return (
        <ClientMessage message="storefront.series.age_gate.r15_description" />
      );
    }
  }
};

const AgeRatingGateActions = ({ children }: { children: ReactNode }) => (
  <EmptyState.Actions>
    <div className="flex flex-wrap justify-center gap-3">{children}</div>
  </EmptyState.Actions>
);

/**
 * Stores the reader's confirmation of the gate's rating and re-renders the
 * page, which opens it. A form, so it works before the page has hydrated.
 */
const AgeRatingGateConfirm = () => {
  const rating = useAgeRatingGateRating();

  return (
    <form action={confirmAgeRatingAction}>
      <input name="rating" type="hidden" value={rating} />
      <AgeRatingGateConfirmButton rating={rating} />
    </form>
  );
};

/** Disabled while the confirmation is on its way, so it is sent once. */
const AgeRatingGateConfirmButton = ({
  rating,
}: {
  rating: RestrictedAgeRating;
}) => {
  const { pending } = useFormStatus();

  return (
    <Button disabled={pending} size="lg" type="submit" variant="secondary">
      <AgeRatingGateConfirmLabel rating={rating} />
    </Button>
  );
};

const AgeRatingGateConfirmLabel = ({
  rating,
}: {
  rating: RestrictedAgeRating;
}) => {
  switch (rating) {
    case "r18": {
      return <ClientMessage message="storefront.series.age_gate.confirm_r18" />;
    }

    case "unknown": {
      return (
        <ClientMessage message="storefront.series.age_gate.confirm_unknown" />
      );
    }

    default: {
      return <ClientMessage message="storefront.series.age_gate.confirm_r15" />;
    }
  }
};

/** The way out for a reader who does not confirm. */
const AgeRatingGateBack = ({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}) => (
  <LinkButton render={<LocaleLink href={href} />} variant="outline">
    {children}
  </LinkButton>
);

export {
  AgeRatingGate as Root,
  AgeRatingGateActions as Actions,
  AgeRatingGateBack as Back,
  AgeRatingGateConfirm as Confirm,
  AgeRatingGateDescription as Description,
  AgeRatingGateHeading as Heading,
  AgeRatingGateTitle as Title,
};
