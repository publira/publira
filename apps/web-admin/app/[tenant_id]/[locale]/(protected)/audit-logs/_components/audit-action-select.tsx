"use client";

import * as Field from "@publira/ui-components/field";
import { Select } from "@publira/ui-components/select";

import { useClientMessages } from "#components/client-message";

interface AuditActionSelectProps {
  defaultValue: string;
}

export const AuditActionSelect = ({ defaultValue }: AuditActionSelectProps) => {
  const t = useClientMessages();

  return (
    <Field.Root>
      <Field.Label>{t("admin.audit.filter.action")}</Field.Label>
      <Field.Content>
        <Select
          defaultValue={defaultValue}
          items={[
            { label: t("admin.audit.actions.all"), value: "" },
            {
              label: t("admin.audit.actions.series_created"),
              value: "series_created",
            },
            {
              label: t("admin.audit.actions.series_updated"),
              value: "series_updated",
            },
            {
              label: t("admin.audit.actions.series_published"),
              value: "series_published",
            },
            {
              label: t("admin.audit.actions.series_unpublished"),
              value: "series_unpublished",
            },
            {
              label: t("admin.audit.actions.series_deleted"),
              value: "series_deleted",
            },
            {
              label: t(
                "admin.audit.actions.series_eye_catch_aspect_image_uploaded"
              ),
              value: "series_eye_catch_aspect_image_uploaded",
            },
            {
              label: t("admin.audit.actions.series_free_windows_created"),
              value: "series_free_windows_created",
            },
            {
              label: t("admin.audit.actions.series_campaign_prices_created"),
              value: "series_campaign_prices_created",
            },
            {
              label: t("admin.audit.actions.series_wait_free_settings_updated"),
              value: "series_wait_free_settings_updated",
            },
            {
              label: t(
                "admin.audit.actions.series_free_after_settings_updated"
              ),
              value: "series_free_after_settings_updated",
            },
            {
              label: t("admin.audit.actions.series_translation_deleted"),
              value: "series_translation_deleted",
            },
            {
              label: t("admin.audit.actions.series_preview_grant_issued"),
              value: "series_preview_grant_issued",
            },
            {
              label: t("admin.audit.actions.episode_created"),
              value: "episode_created",
            },
            {
              label: t("admin.audit.actions.episode_updated"),
              value: "episode_updated",
            },
            {
              label: t("admin.audit.actions.episode_published"),
              value: "episode_published",
            },
            {
              label: t("admin.audit.actions.episode_scheduled"),
              value: "episode_scheduled",
            },
            {
              label: t("admin.audit.actions.episode_unpublished"),
              value: "episode_unpublished",
            },
            {
              label: t("admin.audit.actions.episode_deleted"),
              value: "episode_deleted",
            },
            {
              label: t("admin.audit.actions.episode_translation_deleted"),
              value: "episode_translation_deleted",
            },
            {
              label: t("admin.audit.actions.episode_image_uploaded"),
              value: "episode_image_uploaded",
            },
            {
              label: t(
                "admin.audit.actions.episode_eye_catch_aspect_image_uploaded"
              ),
              value: "episode_eye_catch_aspect_image_uploaded",
            },
            {
              label: t("admin.audit.actions.episode_credits_replaced"),
              value: "episode_credits_replaced",
            },
            {
              label: t("admin.audit.actions.episode_credits_bulk_edited"),
              value: "episode_credits_bulk_edited",
            },
            {
              label: t("admin.audit.actions.episode_review_submitted"),
              value: "episode_review_submitted",
            },
            {
              label: t("admin.audit.actions.episode_review_approved"),
              value: "episode_review_approved",
            },
            {
              label: t("admin.audit.actions.episode_review_returned"),
              value: "episode_review_returned",
            },
            {
              label: t("admin.audit.actions.episode_free_window_created"),
              value: "episode_free_window_created",
            },
            {
              label: t("admin.audit.actions.episode_free_window_deleted"),
              value: "episode_free_window_deleted",
            },
            {
              label: t("admin.audit.actions.episode_campaign_price_created"),
              value: "episode_campaign_price_created",
            },
            {
              label: t("admin.audit.actions.episode_campaign_price_deleted"),
              value: "episode_campaign_price_deleted",
            },
            {
              label: t("admin.audit.actions.episodes_reordered"),
              value: "episodes_reordered",
            },
            {
              label: t("admin.audit.actions.volume_created"),
              value: "volume_created",
            },
            {
              label: t("admin.audit.actions.volume_updated"),
              value: "volume_updated",
            },
            {
              label: t("admin.audit.actions.volume_published"),
              value: "volume_published",
            },
            {
              label: t("admin.audit.actions.volume_unpublished"),
              value: "volume_unpublished",
            },
            {
              label: t("admin.audit.actions.volume_bookstore_links_updated"),
              value: "volume_bookstore_links_updated",
            },
            {
              label: t("admin.audit.actions.volumes_reordered"),
              value: "volumes_reordered",
            },
            {
              label: t("admin.audit.actions.creator_created"),
              value: "creator_created",
            },
            {
              label: t("admin.audit.actions.creator_updated"),
              value: "creator_updated",
            },
            {
              label: t("admin.audit.actions.creator_deleted"),
              value: "creator_deleted",
            },
            {
              label: t("admin.audit.actions.creator_account_linked"),
              value: "creator_account_linked",
            },
            {
              label: t("admin.audit.actions.creator_account_unlinked"),
              value: "creator_account_unlinked",
            },
            {
              label: t("admin.audit.actions.creator_role_created"),
              value: "creator_role_created",
            },
            {
              label: t("admin.audit.actions.creator_role_updated"),
              value: "creator_role_updated",
            },
            {
              label: t("admin.audit.actions.creator_role_deleted"),
              value: "creator_role_deleted",
            },
            {
              label: t("admin.audit.actions.creator_roles_reordered"),
              value: "creator_roles_reordered",
            },
            {
              label: t("admin.audit.actions.label_created"),
              value: "label_created",
            },
            {
              label: t("admin.audit.actions.label_updated"),
              value: "label_updated",
            },
            {
              label: t("admin.audit.actions.label_deleted"),
              value: "label_deleted",
            },
            {
              label: t(
                "admin.audit.actions.label_eye_catch_aspect_image_uploaded"
              ),
              value: "label_eye_catch_aspect_image_uploaded",
            },
            {
              label: t("admin.audit.actions.genre_created"),
              value: "genre_created",
            },
            {
              label: t("admin.audit.actions.genre_updated"),
              value: "genre_updated",
            },
            {
              label: t("admin.audit.actions.genre_deleted"),
              value: "genre_deleted",
            },
            {
              label: t("admin.audit.actions.genre_translation_deleted"),
              value: "genre_translation_deleted",
            },
            {
              label: t("admin.audit.actions.genres_reordered"),
              value: "genres_reordered",
            },
            {
              label: t(
                "admin.audit.actions.genre_eye_catch_aspect_image_uploaded"
              ),
              value: "genre_eye_catch_aspect_image_uploaded",
            },
            {
              label: t("admin.audit.actions.page_created"),
              value: "page_created",
            },
            {
              label: t("admin.audit.actions.page_updated"),
              value: "page_updated",
            },
            {
              label: t("admin.audit.actions.page_deleted"),
              value: "page_deleted",
            },
            {
              label: t("admin.audit.actions.page_unpublished"),
              value: "page_unpublished",
            },
            {
              label: t("admin.audit.actions.page_version_created"),
              value: "page_version_created",
            },
            {
              label: t("admin.audit.actions.page_version_published"),
              value: "page_version_published",
            },
            {
              label: t("admin.audit.actions.page_version_rolled_back"),
              value: "page_version_rolled_back",
            },
            {
              label: t("admin.audit.actions.page_translation_created"),
              value: "page_translation_created",
            },
            {
              label: t("admin.audit.actions.page_translation_deleted"),
              value: "page_translation_deleted",
            },
            {
              label: t("admin.audit.actions.announcement_created"),
              value: "announcement_created",
            },
            {
              label: t("admin.audit.actions.announcement_updated"),
              value: "announcement_updated",
            },
            {
              label: t("admin.audit.actions.announcement_deleted"),
              value: "announcement_deleted",
            },
            {
              label: t("admin.audit.actions.announcement_unpinned"),
              value: "announcement_unpinned",
            },
            {
              label: t("admin.audit.actions.campaign_banner_created"),
              value: "campaign_banner_created",
            },
            {
              label: t("admin.audit.actions.campaign_banner_updated"),
              value: "campaign_banner_updated",
            },
            {
              label: t("admin.audit.actions.campaign_banner_deleted"),
              value: "campaign_banner_deleted",
            },
            {
              label: t("admin.audit.actions.campaign_banners_reordered"),
              value: "campaign_banners_reordered",
            },
            {
              label: t(
                "admin.audit.actions.campaign_banner_aspect_image_uploaded"
              ),
              value: "campaign_banner_aspect_image_uploaded",
            },
            {
              label: t("admin.audit.actions.comment_approved"),
              value: "comment_approved",
            },
            {
              label: t("admin.audit.actions.comment_hidden"),
              value: "comment_hidden",
            },
            {
              label: t("admin.audit.actions.comment_auto_hidden"),
              value: "comment_auto_hidden",
            },
            {
              label: t("admin.audit.actions.comment_restored"),
              value: "comment_restored",
            },
            {
              label: t("admin.audit.actions.comment_purged"),
              value: "comment_purged",
            },
            {
              label: t("admin.audit.actions.comment_report_resolved"),
              value: "comment_report_resolved",
            },
            {
              label: t("admin.audit.actions.comment_report_rejected"),
              value: "comment_report_rejected",
            },
            {
              label: t("admin.audit.actions.contact_message_handled"),
              value: "contact_message_handled",
            },
            {
              label: t("admin.audit.actions.contact_message_reopened"),
              value: "contact_message_reopened",
            },
            {
              label: t("admin.audit.actions.contact_message_assigned"),
              value: "contact_message_assigned",
            },
            {
              label: t("admin.audit.actions.contact_message_unassigned"),
              value: "contact_message_unassigned",
            },
            {
              label: t(
                "admin.audit.actions.contact_message_staff_note_updated"
              ),
              value: "contact_message_staff_note_updated",
            },
            {
              label: t("admin.audit.actions.contact_message_replied"),
              value: "contact_message_replied",
            },
            {
              label: t("admin.audit.actions.reader_suspended"),
              value: "reader_suspended",
            },
            {
              label: t("admin.audit.actions.reader_unsuspended"),
              value: "reader_unsuspended",
            },
            {
              label: t("admin.audit.actions.reader_birth_date_changed"),
              value: "reader_birth_date_changed",
            },
            {
              label: t("admin.audit.actions.reader_birth_date_cleared"),
              value: "reader_birth_date_cleared",
            },
            {
              label: t("admin.audit.actions.reader_icon_removed"),
              value: "reader_icon_removed",
            },
            {
              label: t("admin.audit.actions.reader_mfa_reset"),
              value: "reader_mfa_reset",
            },
            {
              label: t("admin.audit.actions.reader_deleted"),
              value: "reader_deleted",
            },
            {
              label: t("admin.audit.actions.access_ticket_issued"),
              value: "access_ticket_issued",
            },
            {
              label: t("admin.audit.actions.access_ticket_revoked"),
              value: "access_ticket_revoked",
            },
            {
              label: t("admin.audit.actions.purchase_refund_requested"),
              value: "purchase_refund_requested",
            },
            {
              label: t("admin.audit.actions.purchase_refunded"),
              value: "purchase_refunded",
            },
            {
              label: t("admin.audit.actions.payment_reconciliation_started"),
              value: "payment_reconciliation_started",
            },
            {
              label: t("admin.audit.actions.subscription_plan_created"),
              value: "subscription_plan_created",
            },
            {
              label: t("admin.audit.actions.subscription_plan_updated"),
              value: "subscription_plan_updated",
            },
            {
              label: t("admin.audit.actions.subscription_plan_deleted"),
              value: "subscription_plan_deleted",
            },
            {
              label: t("admin.audit.actions.coin_settings_updated"),
              value: "coin_settings_updated",
            },
            {
              label: t("admin.audit.actions.coin_pack_created"),
              value: "coin_pack_created",
            },
            {
              label: t("admin.audit.actions.coin_pack_updated"),
              value: "coin_pack_updated",
            },
            {
              label: t("admin.audit.actions.coin_pack_retired"),
              value: "coin_pack_retired",
            },
            {
              label: t("admin.audit.actions.coin_packs_reordered"),
              value: "coin_packs_reordered",
            },
            {
              label: t("admin.audit.actions.promotion_code_created"),
              value: "promotion_code_created",
            },
            {
              label: t("admin.audit.actions.promotion_code_updated"),
              value: "promotion_code_updated",
            },
            {
              label: t("admin.audit.actions.promotion_code_paused"),
              value: "promotion_code_paused",
            },
            {
              label: t("admin.audit.actions.promotion_code_resumed"),
              value: "promotion_code_resumed",
            },
            {
              label: t("admin.audit.actions.promotion_code_deleted"),
              value: "promotion_code_deleted",
            },
            {
              label: t("admin.audit.actions.royalty_config_updated"),
              value: "royalty_config_updated",
            },
            {
              label: t("admin.audit.actions.royalty_statement_closed"),
              value: "royalty_statement_closed",
            },
            {
              label: t("admin.audit.actions.royalty_statement_exported"),
              value: "royalty_statement_exported",
            },
            {
              label: t(
                "admin.audit.actions.royalty_statement_preview_exported"
              ),
              value: "royalty_statement_preview_exported",
            },
            {
              label: t("admin.audit.actions.stats_exported"),
              value: "stats_exported",
            },
            {
              label: t("admin.audit.actions.purchases_exported"),
              value: "purchases_exported",
            },
            {
              label: t("admin.audit.actions.audit_log_exported"),
              value: "audit_log_exported",
            },
            {
              label: t("admin.audit.actions.tenant_member_added"),
              value: "tenant_member_added",
            },
            {
              label: t("admin.audit.actions.tenant_member_role_updated"),
              value: "tenant_member_role_updated",
            },
            {
              label: t("admin.audit.actions.tenant_member_removed"),
              value: "tenant_member_removed",
            },
            {
              label: t("admin.audit.actions.tenant_admin_invited"),
              value: "tenant_admin_invited",
            },
            {
              label: t("admin.audit.actions.tenant_admin_invite_resent"),
              value: "tenant_admin_invite_resent",
            },
            {
              label: t("admin.audit.actions.tenant_admin_invite_canceled"),
              value: "tenant_admin_invite_canceled",
            },
            {
              label: t("admin.audit.actions.tenant_admin_invite_accepted"),
              value: "tenant_admin_invite_accepted",
            },
            {
              label: t("admin.audit.actions.tenant_site_copy_updated"),
              value: "tenant_site_copy_updated",
            },
            {
              label: t("admin.audit.actions.tenant_timezone_updated"),
              value: "tenant_timezone_updated",
            },
            {
              label: t("admin.audit.actions.tenant_default_locale_updated"),
              value: "tenant_default_locale_updated",
            },
            {
              label: t("admin.audit.actions.tenant_comment_settings_updated"),
              value: "tenant_comment_settings_updated",
            },
            {
              label: t(
                "admin.audit.actions.tenant_creator_page_settings_updated"
              ),
              value: "tenant_creator_page_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_age_verification_updated"),
              value: "tenant_age_verification_updated",
            },
            {
              label: t(
                "admin.audit.actions.tenant_episode_review_settings_updated"
              ),
              value: "tenant_episode_review_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_reader_icon_policy_updated"),
              value: "tenant_reader_icon_policy_updated",
            },
            {
              label: t(
                "admin.audit.actions.tenant_reader_icon_preset_uploaded"
              ),
              value: "tenant_reader_icon_preset_uploaded",
            },
            {
              label: t("admin.audit.actions.tenant_reader_icon_preset_deleted"),
              value: "tenant_reader_icon_preset_deleted",
            },
            {
              label: t("admin.audit.actions.tenant_legal_pages_updated"),
              value: "tenant_legal_pages_updated",
            },
            {
              label: t("admin.audit.actions.tenant_theme_updated"),
              value: "tenant_theme_updated",
            },
            {
              label: t("admin.audit.actions.tenant_dark_theme_updated"),
              value: "tenant_dark_theme_updated",
            },
            {
              label: t("admin.audit.actions.tenant_dark_theme_deleted"),
              value: "tenant_dark_theme_deleted",
            },
            {
              label: t("admin.audit.actions.tenant_logo_uploaded"),
              value: "tenant_logo_uploaded",
            },
            {
              label: t("admin.audit.actions.tenant_logo_deleted"),
              value: "tenant_logo_deleted",
            },
            {
              label: t("admin.audit.actions.tenant_icon_uploaded"),
              value: "tenant_icon_uploaded",
            },
            {
              label: t("admin.audit.actions.tenant_icon_deleted"),
              value: "tenant_icon_deleted",
            },
            {
              label: t("admin.audit.actions.tenant_sign_in_image_uploaded"),
              value: "tenant_sign_in_image_uploaded",
            },
            {
              label: t("admin.audit.actions.tenant_sign_in_image_deleted"),
              value: "tenant_sign_in_image_deleted",
            },
            {
              label: t("admin.audit.actions.tenant_brand_mark_uploaded"),
              value: "tenant_brand_mark_uploaded",
            },
            {
              label: t("admin.audit.actions.tenant_brand_mark_deleted"),
              value: "tenant_brand_mark_deleted",
            },
            {
              label: t("admin.audit.actions.tenant_email_settings_updated"),
              value: "tenant_email_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_smtp_test_email_sent"),
              value: "tenant_smtp_test_email_sent",
            },
            {
              label: t(
                "admin.audit.actions.tenant_inbound_email_settings_updated"
              ),
              value: "tenant_inbound_email_settings_updated",
            },
            {
              label: t(
                "admin.audit.actions.tenant_mail_event_settings_updated"
              ),
              value: "tenant_mail_event_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_payment_settings_updated"),
              value: "tenant_payment_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_purchase_settings_updated"),
              value: "tenant_purchase_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_tax_settings_updated"),
              value: "tenant_tax_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_tip_settings_updated"),
              value: "tenant_tip_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_fcm_credentials_saved"),
              value: "tenant_fcm_credentials_saved",
            },
            {
              label: t("admin.audit.actions.tenant_fcm_credentials_deleted"),
              value: "tenant_fcm_credentials_deleted",
            },
            {
              label: t(
                "admin.audit.actions.tenant_mobile_app_association_updated"
              ),
              value: "tenant_mobile_app_association_updated",
            },
            {
              label: t("admin.audit.actions.tenant_sign_in_settings_updated"),
              value: "tenant_sign_in_settings_updated",
            },
            {
              label: t(
                "admin.audit.actions.tenant_console_sign_in_settings_updated"
              ),
              value: "tenant_console_sign_in_settings_updated",
            },
            {
              label: t(
                "admin.audit.actions.tenant_console_password_sign_in_disabled"
              ),
              value: "tenant_console_password_sign_in_disabled",
            },
            {
              label: t(
                "admin.audit.actions.tenant_console_password_sign_in_enabled"
              ),
              value: "tenant_console_password_sign_in_enabled",
            },
            {
              label: t(
                "admin.audit.actions.tenant_console_provider_mfa_accepted"
              ),
              value: "tenant_console_provider_mfa_accepted",
            },
            {
              label: t(
                "admin.audit.actions.tenant_console_provider_mfa_not_accepted"
              ),
              value: "tenant_console_provider_mfa_not_accepted",
            },
            {
              label: t("admin.audit.actions.api_key_created"),
              value: "api_key_created",
            },
            {
              label: t("admin.audit.actions.api_key_revoked"),
              value: "api_key_revoked",
            },
            {
              label: t("admin.audit.actions.webhook_endpoint_created"),
              value: "webhook_endpoint_created",
            },
            {
              label: t("admin.audit.actions.webhook_endpoint_updated"),
              value: "webhook_endpoint_updated",
            },
            {
              label: t("admin.audit.actions.webhook_endpoint_deleted"),
              value: "webhook_endpoint_deleted",
            },
            {
              label: t("admin.audit.actions.webhook_secret_rotated"),
              value: "webhook_secret_rotated",
            },
            {
              label: t("admin.audit.actions.webhook_delivery_resent"),
              value: "webhook_delivery_resent",
            },
            {
              label: t("admin.audit.actions.webhook_test_sent"),
              value: "webhook_test_sent",
            },
            {
              label: t("admin.audit.actions.tenant_community_limits_updated"),
              value: "tenant_community_limits_updated",
            },
            {
              label: t("admin.audit.actions.tenant_retention_updated"),
              value: "tenant_retention_updated",
            },
            {
              label: t(
                "admin.audit.actions.tenant_email_rejection_settings_updated"
              ),
              value: "tenant_email_rejection_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_analytics_settings_updated"),
              value: "tenant_analytics_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_crawler_settings_updated"),
              value: "tenant_crawler_settings_updated",
            },
            {
              label: t(
                "admin.audit.actions.tenant_episode_image_settings_updated"
              ),
              value: "tenant_episode_image_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_sign_up_settings_updated"),
              value: "tenant_sign_up_settings_updated",
            },
            {
              label: t("admin.audit.actions.tenant_site_verification_updated"),
              value: "tenant_site_verification_updated",
            },
            {
              label: t("admin.audit.actions.admin_identity_signed_in"),
              value: "admin_identity_signed_in",
            },
            {
              label: t("admin.audit.actions.admin_identity_linked"),
              value: "admin_identity_linked",
            },
            {
              label: t("admin.audit.actions.admin_passkey_signed_in"),
              value: "admin_passkey_signed_in",
            },
            {
              label: t("admin.audit.actions.admin_passkey_sign_in_enabled"),
              value: "admin_passkey_sign_in_enabled",
            },
            {
              label: t("admin.audit.actions.admin_mfa_enrolled"),
              value: "admin_mfa_enrolled",
            },
            {
              label: t("admin.audit.actions.admin_mfa_verified"),
              value: "admin_mfa_verified",
            },
            {
              label: t("admin.audit.actions.admin_mfa_recovery_code_used"),
              value: "admin_mfa_recovery_code_used",
            },
            {
              label: t("admin.audit.actions.admin_mfa_disabled"),
              value: "admin_mfa_disabled",
            },
            {
              label: t(
                "admin.audit.actions.admin_mfa_recovery_codes_regenerated"
              ),
              value: "admin_mfa_recovery_codes_regenerated",
            },
            {
              label: t("admin.audit.actions.admin_mfa_passkey_registered"),
              value: "admin_mfa_passkey_registered",
            },
            {
              label: t("admin.audit.actions.admin_mfa_passkey_renamed"),
              value: "admin_mfa_passkey_renamed",
            },
            {
              label: t("admin.audit.actions.admin_mfa_passkey_removed"),
              value: "admin_mfa_passkey_removed",
            },
            {
              label: t("admin.audit.actions.admin_password_changed"),
              value: "admin_password_changed",
            },
            {
              label: t("admin.audit.actions.admin_password_reset"),
              value: "admin_password_reset",
            },
            {
              label: t("admin.audit.actions.admin_email_changed"),
              value: "admin_email_changed",
            },
            {
              label: t("admin.audit.actions.admin_reauthenticated"),
              value: "admin_reauthenticated",
            },
          ]}
          name="action"
        />
      </Field.Content>
    </Field.Root>
  );
};
