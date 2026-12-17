"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { FormMessageRegion } from "@publira/ui-components/form-message";
import type { ReactNode } from "react";

import { updatePlatformRateLimitsAction } from "../../_lib/actions";

/**
 * The form every rate limit is saved from. Its message is placed by
 * {@link RateLimitsFormSaveBar} rather than after the last field, so the
 * answer to a save shows beside the button wherever the page is scrolled.
 */
export const RateLimitsFormRoot = ({ children }: { children: ReactNode }) => (
  <ActionForm.Root
    action={updatePlatformRateLimitsAction}
    className="grid gap-10 md:max-w-4xl"
  >
    {() => children}
  </ActionForm.Root>
);

/**
 * The save button and the message of the last save, kept at the bottom of
 * the window while the form scrolls under it, so neither is a page away from
 * the limit being changed. Below `md` it leaves the right edge to the
 * console's menu button, which floats over the bottom right corner.
 */
export const RateLimitsFormSaveBar = ({
  children,
}: {
  children: ReactNode;
}) => {
  const state = ActionForm.useState();

  return (
    <div className="sticky bottom-0 z-10 grid gap-3 border-t border-border bg-background py-4 pr-16 md:pr-0">
      <FormMessageRegion variant={state?.ok ? "success" : "destructive"}>
        {state?.message}
      </FormMessageRegion>
      <div className="flex justify-end">{children}</div>
    </div>
  );
};

export { RateLimitsFormRoot as Root, RateLimitsFormSaveBar as SaveBar };
