import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import type { PlatformCommunityLimits } from "#lib/platform-policy";

import { PolicyLimitField } from "../../_components/policy-limit-field";
import { updatePlatformCommunityLimitsAction } from "../../_lib/actions";

export const CommunityLimitsForm = ({
  values,
  revision,
  loadErrorMessage,
}: {
  values: PlatformCommunityLimits;
  revision: bigint;
  loadErrorMessage?: string;
}) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
            <Message message="platform.policy.community.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.community.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <ActionForm.Root
      action={updatePlatformCommunityLimitsAction}
      className="grid gap-4 sm:max-w-3xl"
    >
      <Reauthentication.Request />
      <input name="revision" type="hidden" value={String(revision)} />
      <p className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-3 w-80" />}>
          <Message message="platform.policy.community.help" />
        </Suspense>
      </p>
      {/* A save refreshes the policy; the new revision remounts the fields
          instead of changing a mounted field's default. */}
      <div className="grid gap-4 sm:grid-cols-2" key={revision}>
        <PolicyLimitField
          defaultValue={values.commentPost.perMinute}
          disabled={Boolean(loadErrorMessage)}
          name="comment_post_per_minute"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.comment_post_per_minute" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.commentPost.perDay}
          disabled={Boolean(loadErrorMessage)}
          name="comment_post_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.comment_post_per_day" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.commentReport.perMinute}
          disabled={Boolean(loadErrorMessage)}
          name="comment_report_per_minute"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.comment_report_per_minute" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.commentReport.perDay}
          disabled={Boolean(loadErrorMessage)}
          name="comment_report_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.comment_report_per_day" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.contactMessagePerAccount.perHour}
          disabled={Boolean(loadErrorMessage)}
          name="contact_message_per_account_per_hour"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.contact_account_per_hour" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.contactMessagePerAccount.perDay}
          disabled={Boolean(loadErrorMessage)}
          name="contact_message_per_account_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.contact_account_per_day" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.contactMessagePerClient.perHour}
          disabled={Boolean(loadErrorMessage)}
          name="contact_message_per_client_per_hour"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.contact_client_per_hour" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.contactMessagePerClient.perDay}
          disabled={Boolean(loadErrorMessage)}
          name="contact_message_per_client_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.contact_client_per_day" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.episodeRating.perMinute}
          disabled={Boolean(loadErrorMessage)}
          name="episode_rating_per_minute"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.episode_rating_per_minute" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.episodeRating.perDay}
          disabled={Boolean(loadErrorMessage)}
          name="episode_rating_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.episode_rating_per_day" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.viewerPreferences.perMinute}
          disabled={Boolean(loadErrorMessage)}
          name="viewer_preferences_per_minute"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.viewer_preferences_per_minute" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.viewerPreferences.perDay}
          disabled={Boolean(loadErrorMessage)}
          name="viewer_preferences_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.viewer_preferences_per_day" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.notificationSettings.perMinute}
          disabled={Boolean(loadErrorMessage)}
          name="notification_settings_per_minute"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.notification_settings_per_minute" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.notificationSettings.perDay}
          disabled={Boolean(loadErrorMessage)}
          name="notification_settings_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.notification_settings_per_day" />
          </Suspense>
        </PolicyLimitField>
        <PolicyLimitField
          defaultValue={values.duplicateCommentWindowMinutes}
          disabled={Boolean(loadErrorMessage)}
          name="duplicate_comment_window_minutes"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.policy.community.duplicate_window" />
          </Suspense>
        </PolicyLimitField>
      </div>
      {loadErrorMessage ? (
        <FormMessage variant="destructive">{loadErrorMessage}</FormMessage>
      ) : null}
      <div className="mt-2 flex justify-end">
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ActionForm.Submit disabled={Boolean(loadErrorMessage)}>
            <Message message="platform.policy.community.save" />
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
  </ConsoleSection.Root>
);
