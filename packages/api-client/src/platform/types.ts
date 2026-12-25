// Platform.v1 entity messages, so mappers can Pick them the same way as
// types.v1. Request/response wrappers stay on the per-service modules.
export type { PlatformAuditLog } from "../gen/publira/platform/v1/audit_pb.js";

export type { DashboardRecentEvent } from "../gen/publira/platform/v1/dashboard_pb.js";

export type { PlatformEmailSettings } from "../gen/publira/platform/v1/email_pb.js";

export type { PlatformNotification } from "../gen/publira/platform/v1/notification_pb.js";

export type { PlatformOperator } from "../gen/publira/platform/v1/operator_pb.js";

export type {
  AnonymousReadLimits,
  CommunityLimitDefaults,
  HourDayLimit,
  MinuteDayLimit,
  PlatformPolicy,
} from "../gen/publira/platform/v1/policy_pb.js";

export type {
  PlatformSearchBuildFailure,
  PlatformSearchLocaleAnalysis,
  PlatformSearchServing,
  PlatformSearchSettings,
  TestPlatformSearchConnectionResponse,
} from "../gen/publira/platform/v1/search_pb.js";

export type {
  HelpLinkPolicy,
  PlatformSettings,
} from "../gen/publira/platform/v1/settings_pb.js";

export type {
  PlatformGoogleSignInClient,
  PlatformMicrosoftSignInClient,
  PlatformSignInSettings,
} from "../gen/publira/platform/v1/sign_in_pb.js";

export type {
  PlatformStorageCheck,
  PlatformStorageSettings,
} from "../gen/publira/platform/v1/storage_pb.js";

export type {
  Tenant,
  TenantAdminInvitation,
  TenantMember,
} from "../gen/publira/platform/v1/tenant_pb.js";

export type { EndUser } from "../gen/publira/platform/v1/user_pb.js";

export type { PlatformWebPushSettings } from "../gen/publira/platform/v1/webpush_pb.js";

// The types.v1 messages the platform mail event settings service returns.
export type {
  MailEventProvider,
  MailEventSettings,
} from "../gen/publira/types/v1/mail_event_pb.js";

// A types.v1 message the platform policy service returns.
export type { RetentionPeriods } from "../gen/publira/types/v1/types_pb.js";
