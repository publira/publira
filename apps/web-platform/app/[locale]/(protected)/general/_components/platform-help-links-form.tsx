import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { HelpLinkFields } from "#components/help-link-fields";
import { Message } from "#components/message";
import { OFFICIAL_HELP_LINK_POLICY } from "#lib/help-link-policy-shared";
import type { HelpLinkPolicy } from "#lib/help-link-policy-shared";

import { updatePlatformHelpLinkPolicyAction } from "../_lib/actions";

interface PlatformHelpLinksFormProps {
  /** The saved policy, absent when it could not be read. */
  initialHelpLinkPolicy?: HelpLinkPolicy;
  /** Why the settings could not be read, when the whole read failed. */
  loadErrorMessage?: string;
}

/**
 * Where the Platform Console's Help links lead. A policy that could not be
 * read leaves the choice read-only: saving from it would write whatever the
 * form started on over the stored one.
 */
export const PlatformHelpLinksForm = ({
  initialHelpLinkPolicy,
  loadErrorMessage,
}: PlatformHelpLinksFormProps) => {
  const disabled = initialHelpLinkPolicy === undefined;
  const initialPolicy = initialHelpLinkPolicy ?? OFFICIAL_HELP_LINK_POLICY;

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
              <Message message="platform.settings.help_links_title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
              <Message message="platform.settings.help_links_description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <ActionForm.Root
        action={updatePlatformHelpLinkPolicyAction}
        className="grid gap-4 sm:max-w-lg"
      >
        {/* A save refreshes the stored policy; keying on it remounts the
            fields on what is stored. */}
        <HelpLinkFields
          disabled={disabled}
          initialPolicy={initialPolicy}
          key={`${initialPolicy.mode}:${initialPolicy.customBaseUrl}`}
        />

        {disabled ? (
          <FormMessage variant="destructive">
            {loadErrorMessage ?? (
              <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                <Message message="platform.settings.help_links_load_failed" />
              </Suspense>
            )}
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="platform.settings.help_links_reload" />
            </Suspense>
          </FormMessage>
        ) : null}

        <div className="mt-2 flex justify-end gap-2">
          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <ActionForm.Submit disabled={disabled}>
              <Message message="platform.settings.help_links_save" />
            </ActionForm.Submit>
          </Suspense>
        </div>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
