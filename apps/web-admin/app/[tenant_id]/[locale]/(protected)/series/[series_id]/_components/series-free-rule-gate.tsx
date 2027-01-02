import { Fieldset } from "@publira/ui-components/fieldset";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { Message } from "#components/message";
import { isSignedInTenantEditorButNotAdmin } from "#lib/auth-session";
import { getTenantEpisodeReviewSettings } from "#lib/tenant-episode-review-settings";
import { getTenantId } from "#lib/tenant-id";

/**
 * The series' free-reading rules, disabled under a note for an Editor while
 * the tenant requires review: a rule opens episodes that are already
 * published, which no approval covers, so the API leaves it to a Tenant admin.
 * A setting that could not be read is taken as off, and the API refuses what
 * that offers. The fieldset lays out as its children would.
 */
export const SeriesFreeRuleGate = async ({
  children,
}: {
  children: ReactNode;
}) => {
  const [settings, editorButNotAdmin] = await Promise.all([
    getTenantEpisodeReviewSettings(),
    getTenantId().then(isSignedInTenantEditorButNotAdmin),
  ]);

  if (!editorButNotAdmin || !settings.ok || !settings.episodeReviewRequired) {
    return children;
  }

  return (
    <>
      <FormMessage>
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="admin.series.free_rules_admin_only" />
        </Suspense>
      </FormMessage>
      <Fieldset className="contents" disabled>
        {children}
      </Fieldset>
    </>
  );
};
