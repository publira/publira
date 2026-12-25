import { createClient } from "@connectrpc/connect";
import type { Client } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-web";
import type { ConnectTransportOptions } from "@connectrpc/connect-web";

import { AdminAccessTicketService } from "../gen/publira/admin/v1/access_ticket_pb.js";
import { AdminAnnouncementService } from "../gen/publira/admin/v1/announcement_pb.js";
import { AdminApiKeyService } from "../gen/publira/admin/v1/api_key_pb.js";
import { AdminAuditLogService } from "../gen/publira/admin/v1/audit_pb.js";
import { AdminAuthService } from "../gen/publira/admin/v1/auth_pb.js";
import { TenantBrandMarkService } from "../gen/publira/admin/v1/brand_mark_pb.js";
import { AdminCampaignBannerService } from "../gen/publira/admin/v1/campaign_banner_pb.js";
import { AdminCoinService } from "../gen/publira/admin/v1/coin_pb.js";
import { AdminCommentService } from "../gen/publira/admin/v1/comment_pb.js";
import { AdminContactService } from "../gen/publira/admin/v1/contact_pb.js";
import { AdminCreatorService } from "../gen/publira/admin/v1/creator_pb.js";
import { AdminCreatorRoleService } from "../gen/publira/admin/v1/creator_role_pb.js";
import { AdminDashboardService } from "../gen/publira/admin/v1/dashboard_pb.js";
import { AdminEmailSettingsService } from "../gen/publira/admin/v1/email_pb.js";
import { AdminEngagementService } from "../gen/publira/admin/v1/engagement_pb.js";
import { AdminFcmSettingsService } from "../gen/publira/admin/v1/fcm_pb.js";
import { AdminGenreService } from "../gen/publira/admin/v1/genre_pb.js";
import { AdminInboundEmailSettingsService } from "../gen/publira/admin/v1/inbound_email_pb.js";
import { AdminLabelService } from "../gen/publira/admin/v1/label_pb.js";
import { AdminMailEventSettingsService } from "../gen/publira/admin/v1/mail_event_pb.js";
import { AdminTenantMemberService } from "../gen/publira/admin/v1/member_pb.js";
import { AdminNotificationService } from "../gen/publira/admin/v1/notification_pb.js";
import { AdminPagesService } from "../gen/publira/admin/v1/page_pb.js";
import { AdminPaymentSettingsService } from "../gen/publira/admin/v1/payment_pb.js";
import { AdminPaymentReconciliationService } from "../gen/publira/admin/v1/payment_reconciliation_pb.js";
import { AdminPromotionCodeService } from "../gen/publira/admin/v1/promotion_code_pb.js";
import { AdminPurchaseService } from "../gen/publira/admin/v1/purchase_pb.js";
import { AdminRoyaltyService } from "../gen/publira/admin/v1/royalty_pb.js";
import { AdminSeriesService } from "../gen/publira/admin/v1/series_pb.js";
import { AdminSubscriptionPlanService } from "../gen/publira/admin/v1/subscription_plan_pb.js";
import { TenantSettingsService } from "../gen/publira/admin/v1/tenant_pb.js";
import { TenantThemeService } from "../gen/publira/admin/v1/theme_pb.js";
import { AdminUserService } from "../gen/publira/admin/v1/user_pb.js";
import { AdminWebhookService } from "../gen/publira/admin/v1/webhook_pb.js";
import { createApiGrpcTransport } from "../grpc-session.js";
import { createTenantHeaderInterceptor } from "../tenant-header.js";
import type { TenantHeaderOptions } from "../tenant-header.js";
import { createTracingInterceptor } from "../tracing.js";
import type { TransportType } from "../transport-type.js";

export type { TransportType } from "../transport-type.js";

export type AdminApiClientOptions = {
  baseUrl: string;
  transport?: TransportType;
} & Omit<ConnectTransportOptions, "baseUrl"> &
  TenantHeaderOptions;

export interface AdminApiClient {
  accessTickets: Client<typeof AdminAccessTicketService>;
  apiKeys: Client<typeof AdminApiKeyService>;
  audit: Client<typeof AdminAuditLogService>;
  auth: Client<typeof AdminAuthService>;
  brandMarks: Client<typeof TenantBrandMarkService>;
  campaignBanners: Client<typeof AdminCampaignBannerService>;
  coins: Client<typeof AdminCoinService>;
  comments: Client<typeof AdminCommentService>;
  contact: Client<typeof AdminContactService>;
  creator: Client<typeof AdminCreatorService>;
  creatorRole: Client<typeof AdminCreatorRoleService>;
  dashboard: Client<typeof AdminDashboardService>;
  emailSettings: Client<typeof AdminEmailSettingsService>;
  engagement: Client<typeof AdminEngagementService>;
  fcmSettings: Client<typeof AdminFcmSettingsService>;
  genre: Client<typeof AdminGenreService>;
  inboundEmailSettings: Client<typeof AdminInboundEmailSettingsService>;
  label: Client<typeof AdminLabelService>;
  mailEventSettings: Client<typeof AdminMailEventSettingsService>;
  members: Client<typeof AdminTenantMemberService>;
  announcement: Client<typeof AdminAnnouncementService>;
  notification: Client<typeof AdminNotificationService>;
  pages: Client<typeof AdminPagesService>;
  paymentReconciliations: Client<typeof AdminPaymentReconciliationService>;
  paymentSettings: Client<typeof AdminPaymentSettingsService>;
  promotionCodes: Client<typeof AdminPromotionCodeService>;
  purchases: Client<typeof AdminPurchaseService>;
  royalties: Client<typeof AdminRoyaltyService>;
  series: Client<typeof AdminSeriesService>;
  subscriptionPlans: Client<typeof AdminSubscriptionPlanService>;
  tenantSettings: Client<typeof TenantSettingsService>;
  theme: Client<typeof TenantThemeService>;
  users: Client<typeof AdminUserService>;
  webhooks: Client<typeof AdminWebhookService>;
}

export const createAdminApiClient = (
  options: AdminApiClientOptions
): AdminApiClient => {
  const {
    baseUrl,
    tenantId,
    transport = "connect",
    ...transportOptions
  } = options;

  const tenantHeaderInterceptor = createTenantHeaderInterceptor({
    tenantId,
  });

  const interceptors = [
    createTracingInterceptor(transport),
    ...(tenantHeaderInterceptor ? [tenantHeaderInterceptor] : []),
    ...(transportOptions.interceptors ?? []),
  ];

  const transportInstance =
    transport === "grpc"
      ? createApiGrpcTransport({
          baseUrl,
          ...transportOptions,
          interceptors,
        })
      : createConnectTransport({
          baseUrl,
          ...transportOptions,
          interceptors,
        });

  return {
    accessTickets: createClient(AdminAccessTicketService, transportInstance),
    announcement: createClient(AdminAnnouncementService, transportInstance),
    apiKeys: createClient(AdminApiKeyService, transportInstance),
    audit: createClient(AdminAuditLogService, transportInstance),
    auth: createClient(AdminAuthService, transportInstance),
    brandMarks: createClient(TenantBrandMarkService, transportInstance),
    campaignBanners: createClient(
      AdminCampaignBannerService,
      transportInstance
    ),
    coins: createClient(AdminCoinService, transportInstance),
    comments: createClient(AdminCommentService, transportInstance),
    contact: createClient(AdminContactService, transportInstance),
    creator: createClient(AdminCreatorService, transportInstance),
    creatorRole: createClient(AdminCreatorRoleService, transportInstance),
    dashboard: createClient(AdminDashboardService, transportInstance),
    emailSettings: createClient(AdminEmailSettingsService, transportInstance),
    engagement: createClient(AdminEngagementService, transportInstance),
    fcmSettings: createClient(AdminFcmSettingsService, transportInstance),
    genre: createClient(AdminGenreService, transportInstance),
    inboundEmailSettings: createClient(
      AdminInboundEmailSettingsService,
      transportInstance
    ),
    label: createClient(AdminLabelService, transportInstance),
    mailEventSettings: createClient(
      AdminMailEventSettingsService,
      transportInstance
    ),
    members: createClient(AdminTenantMemberService, transportInstance),
    notification: createClient(AdminNotificationService, transportInstance),
    pages: createClient(AdminPagesService, transportInstance),
    paymentReconciliations: createClient(
      AdminPaymentReconciliationService,
      transportInstance
    ),
    paymentSettings: createClient(
      AdminPaymentSettingsService,
      transportInstance
    ),
    promotionCodes: createClient(AdminPromotionCodeService, transportInstance),
    purchases: createClient(AdminPurchaseService, transportInstance),
    royalties: createClient(AdminRoyaltyService, transportInstance),
    series: createClient(AdminSeriesService, transportInstance),
    subscriptionPlans: createClient(
      AdminSubscriptionPlanService,
      transportInstance
    ),
    tenantSettings: createClient(TenantSettingsService, transportInstance),
    theme: createClient(TenantThemeService, transportInstance),
    users: createClient(AdminUserService, transportInstance),
    webhooks: createClient(AdminWebhookService, transportInstance),
  };
};
