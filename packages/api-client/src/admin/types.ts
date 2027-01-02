export * from "../gen/publira/types/v1/types_pb.js";

// Admin.v1 entity messages, so mappers can Pick them the same way as
// types.v1. Request/response wrappers stay on the per-service modules.
export type { AdminAccessTicket } from "../gen/publira/admin/v1/access_ticket_pb.js";

export type { AdminAnnouncement } from "../gen/publira/admin/v1/announcement_pb.js";

export type { ApiKey } from "../gen/publira/admin/v1/api_key_pb.js";

export type { AdminAuditLog } from "../gen/publira/admin/v1/audit_pb.js";

export type { AdminTenantBrandMark } from "../gen/publira/admin/v1/brand_mark_pb.js";

export type { AdminCampaignBanner } from "../gen/publira/admin/v1/campaign_banner_pb.js";

export type {
  CoinNameTranslation,
  CoinPack,
  TenantCoinSettings,
} from "../gen/publira/admin/v1/coin_pb.js";

export type {
  AdminComment,
  CommentReport,
} from "../gen/publira/admin/v1/comment_pb.js";

// The public API's enums an admin.v1 entity carries, so that one set of values
// is not spelled two ways.
export { InAppPurchaseStore } from "../gen/publira/v1/catalog_pb.js";

export { CommentReportReason } from "../gen/publira/v1/comment_pb.js";

export type {
  ContactMessage,
  ContactMessageEntry,
} from "../gen/publira/admin/v1/contact_pb.js";

export type {
  CreatorAccount,
  CreatorCredit,
  CreditedEpisode,
  CreditedSeries,
} from "../gen/publira/admin/v1/creator_pb.js";

export type { TenantEmailSettings } from "../gen/publira/admin/v1/email_pb.js";

export type {
  AudienceStatsRow,
  AudienceStatsTotals,
  EpisodePageReach,
  EpisodeReadThrough,
  RetentionCohort,
  RevenueStatsRow,
  RevenueStatsTotals,
} from "../gen/publira/admin/v1/engagement_pb.js";

export type { TenantFcmSettings } from "../gen/publira/admin/v1/fcm_pb.js";

export type {
  InboundEmailProvider,
  TenantInboundEmailSettings,
} from "../gen/publira/admin/v1/inbound_email_pb.js";

export type {
  MailEventProvider,
  MailEventSettings,
} from "../gen/publira/types/v1/mail_event_pb.js";

export type {
  TenantAdminInvitation,
  TenantMember,
} from "../gen/publira/admin/v1/member_pb.js";

export type { AdminNotification } from "../gen/publira/admin/v1/notification_pb.js";

export type {
  PaymentProvider,
  TenantAppStorePaymentSettings,
  TenantGooglePlayPaymentSettings,
  TenantPaymentProviderSettings,
  TenantStorePaymentSettings,
  TenantStoreProduct,
} from "../gen/publira/admin/v1/payment_pb.js";

export type {
  PaymentReconciliation,
  PaymentReconciliationFinding,
} from "../gen/publira/admin/v1/payment_reconciliation_pb.js";

export type {
  PromotionCode,
  PromotionCodeLimits,
  PromotionCodeRedemption,
} from "../gen/publira/admin/v1/promotion_code_pb.js";

export type { AdminPurchase } from "../gen/publira/admin/v1/purchase_pb.js";

export type {
  RoyaltyConfig,
  RoyaltyCreatorSubtotal,
  RoyaltyStatement,
  RoyaltyStatementLine,
  RoyaltyStatementTotals,
} from "../gen/publira/admin/v1/royalty_pb.js";

export type {
  AdminEpisodeCampaignPrice,
  AdminEpisodeFreeWindow,
  AdminVolume,
  EpisodeInReview,
  EpisodePublication,
  EpisodeReviewRound,
  SeriesFreeAfterSettings,
  SeriesWaitFreeSettings,
} from "../gen/publira/admin/v1/series_pb.js";

export type { AdminSubscriptionPlan } from "../gen/publira/admin/v1/subscription_plan_pb.js";

export type {
  KnownCrawler,
  TenantAnalyticsSettings,
  TenantAndroidAppAssociation,
  TenantAppleSignInSettings,
  TenantCommunityLimitOverrides,
  TenantConsoleGoogleSignInClient,
  TenantConsoleMicrosoftSignInClient,
  TenantConsoleSignInSettings,
  TenantCrawlerSettings,
  TenantEmailRejectionSettings,
  TenantEpisodeImageSettings,
  TenantGoogleSignInSettings,
  TenantMicrosoftSignInSettings,
  TenantIosAppAssociation,
  TenantLegalPage,
  TenantLegalPages,
  TenantMobileAppAssociation,
  TenantPurchaseSettings,
  TenantRetentionOverrides,
  TenantSignInSettings,
  TenantSignUpSettings,
  TenantSiteVerification,
  TenantTaxSettings,
} from "../gen/publira/admin/v1/tenant_pb.js";

export type {
  AdminReader,
  ReaderSubscription,
  ReaderWaitFreeState,
  ReaderWaitFreeTicket,
  AdminTenantUser,
} from "../gen/publira/admin/v1/user_pb.js";

export type {
  WebhookDelivery,
  WebhookEndpoint,
} from "../gen/publira/admin/v1/webhook_pb.js";

// platform.v1 limit messages, which the tenant settings RPCs embed as the
// platform values a tenant's own limits are read and bounded against.
export type {
  CommunityLimitDefaults,
  HourDayLimit,
  MinuteDayLimit,
} from "../gen/publira/platform/v1/policy_pb.js";
