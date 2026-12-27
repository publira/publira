import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantCommunityLimitSettings } from "#lib/tenant-community-limits";
import { MAX_DUPLICATE_COMMENT_WINDOW_MINUTES } from "#lib/tenant-policy-shared";

import * as SettingsCard from "../../_components/settings-card";
import { updateTenantCommunityLimitsAction } from "../_lib/actions";
import * as PolicyLimit from "./policy-limit";

interface TenantCommunityLimitsFormProps {
  canEdit: boolean;
  /** What the tenant and the platform have stored, absent when the read failed. */
  initialSettings?: TenantCommunityLimitSettings;
  loadErrorMessage?: string;
  tenantId: string;
}

/** A limit with no override shows the platform value, which is the loosest a save accepts. */
const CommunityLimitFields = ({
  overrides,
  platformDefaults,
}: Pick<TenantCommunityLimitSettings, "overrides" | "platformDefaults">) => (
  <>
    <PolicyLimit.Root initialUseDefault={overrides.commentPost === undefined}>
      <PolicyLimit.Heading>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="admin.settings.policy.community.comment_post_legend" />
        </Suspense>
      </PolicyLimit.Heading>
      <PolicyLimit.PlatformValue>
        <Suspense fallback={<SkeletonLine className="h-3 w-48" />}>
          <Message
            message="admin.settings.policy.community.platform_minute_day"
            values={{
              per_day: platformDefaults.commentPost.perDay,
              per_minute: platformDefaults.commentPost.perMinute,
            }}
          />
        </Suspense>
      </PolicyLimit.PlatformValue>
      <PolicyLimit.Values>
        <PolicyLimit.Value
          defaultValue={
            (overrides.commentPost ?? platformDefaults.commentPost).perMinute
          }
          name="comment_post_per_minute"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.comment_post_per_minute" />
          </Suspense>
        </PolicyLimit.Value>
        <PolicyLimit.Value
          defaultValue={
            (overrides.commentPost ?? platformDefaults.commentPost).perDay
          }
          name="comment_post_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.comment_post_per_day" />
          </Suspense>
        </PolicyLimit.Value>
      </PolicyLimit.Values>
    </PolicyLimit.Root>

    <PolicyLimit.Root initialUseDefault={overrides.commentReport === undefined}>
      <PolicyLimit.Heading>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="admin.settings.policy.community.comment_report_legend" />
        </Suspense>
      </PolicyLimit.Heading>
      <PolicyLimit.PlatformValue>
        <Suspense fallback={<SkeletonLine className="h-3 w-48" />}>
          <Message
            message="admin.settings.policy.community.platform_minute_day"
            values={{
              per_day: platformDefaults.commentReport.perDay,
              per_minute: platformDefaults.commentReport.perMinute,
            }}
          />
        </Suspense>
      </PolicyLimit.PlatformValue>
      <PolicyLimit.Values>
        <PolicyLimit.Value
          defaultValue={
            (overrides.commentReport ?? platformDefaults.commentReport)
              .perMinute
          }
          name="comment_report_per_minute"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.comment_report_per_minute" />
          </Suspense>
        </PolicyLimit.Value>
        <PolicyLimit.Value
          defaultValue={
            (overrides.commentReport ?? platformDefaults.commentReport).perDay
          }
          name="comment_report_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.comment_report_per_day" />
          </Suspense>
        </PolicyLimit.Value>
      </PolicyLimit.Values>
    </PolicyLimit.Root>

    <PolicyLimit.Root
      initialUseDefault={overrides.duplicateCommentWindowMinutes === undefined}
    >
      <PolicyLimit.Heading>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="admin.settings.policy.community.duplicate_window_legend" />
        </Suspense>
      </PolicyLimit.Heading>
      <PolicyLimit.PlatformValue>
        <Suspense fallback={<SkeletonLine className="h-3 w-48" />}>
          <Message
            message="admin.settings.policy.community.platform_window"
            values={{
              minutes: platformDefaults.duplicateCommentWindowMinutes,
            }}
          />
        </Suspense>
      </PolicyLimit.PlatformValue>
      <PolicyLimit.Values>
        <PolicyLimit.Value
          defaultValue={
            overrides.duplicateCommentWindowMinutes ??
            platformDefaults.duplicateCommentWindowMinutes
          }
          max={MAX_DUPLICATE_COMMENT_WINDOW_MINUTES}
          name="duplicate_comment_window_minutes"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.duplicate_window_label" />
          </Suspense>
        </PolicyLimit.Value>
      </PolicyLimit.Values>
      <PolicyLimit.Description>
        <Suspense fallback={<SkeletonLine className="h-3 w-3/4" />}>
          <Message message="admin.settings.policy.community.duplicate_window_description" />
        </Suspense>
      </PolicyLimit.Description>
    </PolicyLimit.Root>

    <PolicyLimit.Root initialUseDefault={overrides.episodeRating === undefined}>
      <PolicyLimit.Heading>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="admin.settings.policy.community.episode_rating_legend" />
        </Suspense>
      </PolicyLimit.Heading>
      <PolicyLimit.PlatformValue>
        <Suspense fallback={<SkeletonLine className="h-3 w-48" />}>
          <Message
            message="admin.settings.policy.community.platform_minute_day"
            values={{
              per_day: platformDefaults.episodeRating.perDay,
              per_minute: platformDefaults.episodeRating.perMinute,
            }}
          />
        </Suspense>
      </PolicyLimit.PlatformValue>
      <PolicyLimit.Values>
        <PolicyLimit.Value
          defaultValue={
            (overrides.episodeRating ?? platformDefaults.episodeRating)
              .perMinute
          }
          name="episode_rating_per_minute"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.episode_rating_per_minute" />
          </Suspense>
        </PolicyLimit.Value>
        <PolicyLimit.Value
          defaultValue={
            (overrides.episodeRating ?? platformDefaults.episodeRating).perDay
          }
          name="episode_rating_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.episode_rating_per_day" />
          </Suspense>
        </PolicyLimit.Value>
      </PolicyLimit.Values>
    </PolicyLimit.Root>

    <PolicyLimit.Root
      initialUseDefault={overrides.contactMessagePerAccount === undefined}
    >
      <PolicyLimit.Heading>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="admin.settings.policy.community.contact_per_account_legend" />
        </Suspense>
      </PolicyLimit.Heading>
      <PolicyLimit.PlatformValue>
        <Suspense fallback={<SkeletonLine className="h-3 w-48" />}>
          <Message
            message="admin.settings.policy.community.platform_hour_day"
            values={{
              per_day: platformDefaults.contactMessagePerAccount.perDay,
              per_hour: platformDefaults.contactMessagePerAccount.perHour,
            }}
          />
        </Suspense>
      </PolicyLimit.PlatformValue>
      <PolicyLimit.Values>
        <PolicyLimit.Value
          defaultValue={
            (
              overrides.contactMessagePerAccount ??
              platformDefaults.contactMessagePerAccount
            ).perHour
          }
          name="contact_message_per_account_per_hour"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.contact_account_per_hour" />
          </Suspense>
        </PolicyLimit.Value>
        <PolicyLimit.Value
          defaultValue={
            (
              overrides.contactMessagePerAccount ??
              platformDefaults.contactMessagePerAccount
            ).perDay
          }
          name="contact_message_per_account_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.contact_account_per_day" />
          </Suspense>
        </PolicyLimit.Value>
      </PolicyLimit.Values>
    </PolicyLimit.Root>

    <PolicyLimit.Root
      initialUseDefault={overrides.contactMessagePerClient === undefined}
    >
      <PolicyLimit.Heading>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="admin.settings.policy.community.contact_per_client_legend" />
        </Suspense>
      </PolicyLimit.Heading>
      <PolicyLimit.PlatformValue>
        <Suspense fallback={<SkeletonLine className="h-3 w-48" />}>
          <Message
            message="admin.settings.policy.community.platform_hour_day"
            values={{
              per_day: platformDefaults.contactMessagePerClient.perDay,
              per_hour: platformDefaults.contactMessagePerClient.perHour,
            }}
          />
        </Suspense>
      </PolicyLimit.PlatformValue>
      <PolicyLimit.Values>
        <PolicyLimit.Value
          defaultValue={
            (
              overrides.contactMessagePerClient ??
              platformDefaults.contactMessagePerClient
            ).perHour
          }
          name="contact_message_per_client_per_hour"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.contact_client_per_hour" />
          </Suspense>
        </PolicyLimit.Value>
        <PolicyLimit.Value
          defaultValue={
            (
              overrides.contactMessagePerClient ??
              platformDefaults.contactMessagePerClient
            ).perDay
          }
          name="contact_message_per_client_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.contact_client_per_day" />
          </Suspense>
        </PolicyLimit.Value>
      </PolicyLimit.Values>
    </PolicyLimit.Root>

    <PolicyLimit.Root
      initialUseDefault={overrides.viewerPreferences === undefined}
    >
      <PolicyLimit.Heading>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="admin.settings.policy.community.viewer_preferences_legend" />
        </Suspense>
      </PolicyLimit.Heading>
      <PolicyLimit.PlatformValue>
        <Suspense fallback={<SkeletonLine className="h-3 w-48" />}>
          <Message
            message="admin.settings.policy.community.platform_minute_day"
            values={{
              per_day: platformDefaults.viewerPreferences.perDay,
              per_minute: platformDefaults.viewerPreferences.perMinute,
            }}
          />
        </Suspense>
      </PolicyLimit.PlatformValue>
      <PolicyLimit.Values>
        <PolicyLimit.Value
          defaultValue={
            (overrides.viewerPreferences ?? platformDefaults.viewerPreferences)
              .perMinute
          }
          name="viewer_preferences_per_minute"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.viewer_preferences_per_minute" />
          </Suspense>
        </PolicyLimit.Value>
        <PolicyLimit.Value
          defaultValue={
            (overrides.viewerPreferences ?? platformDefaults.viewerPreferences)
              .perDay
          }
          name="viewer_preferences_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.viewer_preferences_per_day" />
          </Suspense>
        </PolicyLimit.Value>
      </PolicyLimit.Values>
    </PolicyLimit.Root>

    <PolicyLimit.Root
      initialUseDefault={overrides.notificationSettings === undefined}
    >
      <PolicyLimit.Heading>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="admin.settings.policy.community.notification_settings_legend" />
        </Suspense>
      </PolicyLimit.Heading>
      <PolicyLimit.PlatformValue>
        <Suspense fallback={<SkeletonLine className="h-3 w-48" />}>
          <Message
            message="admin.settings.policy.community.platform_minute_day"
            values={{
              per_day: platformDefaults.notificationSettings.perDay,
              per_minute: platformDefaults.notificationSettings.perMinute,
            }}
          />
        </Suspense>
      </PolicyLimit.PlatformValue>
      <PolicyLimit.Values>
        <PolicyLimit.Value
          defaultValue={
            (
              overrides.notificationSettings ??
              platformDefaults.notificationSettings
            ).perMinute
          }
          name="notification_settings_per_minute"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.notification_settings_per_minute" />
          </Suspense>
        </PolicyLimit.Value>
        <PolicyLimit.Value
          defaultValue={
            (
              overrides.notificationSettings ??
              platformDefaults.notificationSettings
            ).perDay
          }
          name="notification_settings_per_day"
        >
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.policy.community.notification_settings_per_day" />
          </Suspense>
        </PolicyLimit.Value>
      </PolicyLimit.Values>
    </PolicyLimit.Root>
  </>
);

export const TenantCommunityLimitsForm = ({
  canEdit,
  initialSettings,
  loadErrorMessage,
  tenantId,
}: TenantCommunityLimitsFormProps) => (
  <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="admin.settings.policy.community.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.policy.community.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <SettingsCard.Form
      action={updateTenantCommunityLimitsAction}
      className="sm:max-w-3xl"
    >
      <input name="tenant_id" type="hidden" value={tenantId} />

      {initialSettings ? (
        <StoredFields
          stored={{
            overrides: initialSettings.overrides,
            platformDefaults: initialSettings.platformDefaults,
            revision: String(initialSettings.revision),
          }}
        >
          {/* Sent back so a stale save is refused. */}
          <input
            name="revision"
            type="hidden"
            value={String(initialSettings.revision)}
          />
          <SettingsCard.Fieldset>
            <CommunityLimitFields
              overrides={initialSettings.overrides}
              platformDefaults={initialSettings.platformDefaults}
            />
          </SettingsCard.Fieldset>
        </StoredFields>
      ) : null}

      <SettingsCard.Notices>
        <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
          <Message message="admin.settings.policy.community.load_error_hint" />
        </Suspense>
      </SettingsCard.Notices>

      <SettingsCard.Actions>
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <SettingsCard.Submit>
            <SettingsCard.SubmitLabel>
              <Message message="admin.settings.policy.community.submit" />
            </SettingsCard.SubmitLabel>
          </SettingsCard.Submit>
        </Suspense>
      </SettingsCard.Actions>
    </SettingsCard.Form>
  </SettingsCard.Root>
);
