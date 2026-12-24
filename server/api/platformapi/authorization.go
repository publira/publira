package platformapi

import (
	"context"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

// platformAccess is what a procedure of publira.platform.v1 asks of its caller
// before its handler runs.
type platformAccess int

const (
	// platformAnyRole admits an operator session of any platform role, and the
	// platform service token for the procedures in [serviceProcedures].
	platformAnyRole platformAccess = iota + 1
	// platformWriteRole admits an operator session whose role may change
	// shared platform or tenant state, which platform_auditor's may not.
	platformWriteRole
	// platformOpen is served without a session, because signing in, the
	// first-run setup, and the links in the mails they send run before one
	// exists. Its handler checks whatever credential the call needs, including
	// the session of the RPCs in the same services that act on the signed-in
	// operator's own account.
	platformOpen
)

// platformProcedures is the platform-wide authorization boundary: every
// procedure of publira.platform.v1 and what it asks of its caller. Both
// interceptors refuse a procedure this map does not name, or names for the
// other interceptor, so an RPC added without an entry fails closed rather than
// open to every role, and TestEveryPlatformProcedureIsClassified fails until it
// has one.
var platformProcedures = map[string]platformAccess{
	publirasplatformv1connect.PlatformEmailSettingsServiceUpdatePlatformEmailSettingsProcedure:         platformWriteRole,
	publirasplatformv1connect.PlatformEmailSettingsServiceSendPlatformSmtpTestEmailProcedure:           platformWriteRole,
	publirasplatformv1connect.PlatformSettingsServiceUpdatePlatformSettingsProcedure:                   platformWriteRole,
	publirasplatformv1connect.PlatformPolicyServiceUpdatePlatformPolicyProcedure:                       platformWriteRole,
	publirasplatformv1connect.PlatformPolicyServiceUpdatePlatformRetentionDefaultsProcedure:            platformWriteRole,
	publirasplatformv1connect.PlatformSignInSettingsServiceUpdatePlatformSignInSettingsProcedure:       platformWriteRole,
	publirasplatformv1connect.PlatformStorageSettingsServiceUpdatePlatformStorageSettingsProcedure:     platformWriteRole,
	publirasplatformv1connect.PlatformStorageSettingsServiceTestPlatformStorageConnectionProcedure:     platformWriteRole,
	publirasplatformv1connect.PlatformSearchSettingsServiceUpdatePlatformSearchSettingsProcedure:       platformWriteRole,
	publirasplatformv1connect.PlatformSearchSettingsServiceTestPlatformSearchConnectionProcedure:       platformWriteRole,
	publirasplatformv1connect.PlatformWebPushSettingsServiceUpdatePlatformWebPushSubjectProcedure:      platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceCreateTenantProcedure:                               platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceUpdateTenantProcedure:                               platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceSuspendTenantProcedure:                              platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceResumeTenantProcedure:                               platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceDeleteTenantProcedure:                               platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceAddTenantMemberProcedure:                            platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceUpdateTenantMemberRoleProcedure:                     platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceRemoveTenantMemberProcedure:                         platformWriteRole,
	publirasplatformv1connect.PlatformMailEventSettingsServiceUpdatePlatformMailEventSettingsProcedure: platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceCreateTenantAdminInvitationProcedure:                platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceResendTenantAdminInvitationProcedure:                platformWriteRole,
	publirasplatformv1connect.PlatformTenantServiceCancelTenantAdminInvitationProcedure:                platformWriteRole,
	publirasplatformv1connect.PlatformUserServiceSuspendEndUserProcedure:                               platformWriteRole,
	publirasplatformv1connect.PlatformUserServiceUnsuspendEndUserProcedure:                             platformWriteRole,
	publirasplatformv1connect.PlatformUserServiceDeleteEndUserProcedure:                                platformWriteRole,
	publirasplatformv1connect.PlatformOperatorServiceCreateOperatorProcedure:                           platformWriteRole,
	publirasplatformv1connect.PlatformOperatorServiceUpdateOperatorRoleProcedure:                       platformWriteRole,
	publirasplatformv1connect.PlatformOperatorServiceSuspendOperatorProcedure:                          platformWriteRole,
	publirasplatformv1connect.PlatformOperatorServiceUnsuspendOperatorProcedure:                        platformWriteRole,
	publirasplatformv1connect.PlatformOperatorServiceDeactivateOperatorProcedure:                       platformWriteRole,

	publirasplatformv1connect.PlatformAuditLogServiceListAuditLogsProcedure:                           platformAnyRole,
	publirasplatformv1connect.PlatformAuditLogServiceExportAuditLogsProcedure:                         platformAnyRole,
	publirasplatformv1connect.PlatformDashboardServiceGetDashboardSummaryProcedure:                    platformAnyRole,
	publirasplatformv1connect.PlatformEmailSettingsServiceGetPlatformEmailSettingsProcedure:           platformAnyRole,
	publirasplatformv1connect.PlatformMailEventSettingsServiceListPlatformMailEventProvidersProcedure: platformAnyRole,
	publirasplatformv1connect.PlatformMailEventSettingsServiceGetPlatformMailEventSettingsProcedure:   platformAnyRole,
	publirasplatformv1connect.PlatformNotificationServiceListNotificationsProcedure:                   platformAnyRole,
	publirasplatformv1connect.PlatformNotificationServiceCountUnreadNotificationsProcedure:            platformAnyRole,
	publirasplatformv1connect.PlatformNotificationServiceMarkNotificationAsReadProcedure:              platformAnyRole,
	publirasplatformv1connect.PlatformNotificationServiceMarkAllNotificationsAsReadProcedure:          platformAnyRole,
	publirasplatformv1connect.PlatformOperatorServiceListOperatorsProcedure:                           platformAnyRole,
	publirasplatformv1connect.PlatformOperatorServiceGetOperatorProcedure:                             platformAnyRole,
	publirasplatformv1connect.PlatformPolicyServiceGetPlatformPolicyProcedure:                         platformAnyRole,
	publirasplatformv1connect.PlatformPolicyServiceGetPlatformRetentionDefaultsProcedure:              platformAnyRole,
	publirasplatformv1connect.PlatformSearchSettingsServiceGetPlatformSearchSettingsProcedure:         platformAnyRole,
	publirasplatformv1connect.PlatformSettingsServiceGetPlatformSettingsProcedure:                     platformAnyRole,
	publirasplatformv1connect.PlatformSignInSettingsServiceGetPlatformSignInSettingsProcedure:         platformAnyRole,
	publirasplatformv1connect.PlatformStorageSettingsServiceGetPlatformStorageSettingsProcedure:       platformAnyRole,
	publirasplatformv1connect.PlatformTenantServiceListTenantsProcedure:                               platformAnyRole,
	publirasplatformv1connect.PlatformTenantServiceGetTenantProcedure:                                 platformAnyRole,
	publirasplatformv1connect.PlatformTenantServiceListTenantMembersProcedure:                         platformAnyRole,
	publirasplatformv1connect.PlatformTenantServiceListTenantAdminInvitationsProcedure:                platformAnyRole,
	publirasplatformv1connect.PlatformUserServiceListEndUsersProcedure:                                platformAnyRole,
	publirasplatformv1connect.PlatformUserServiceGetEndUserProcedure:                                  platformAnyRole,
	publirasplatformv1connect.PlatformWebPushSettingsServiceGetPlatformWebPushSettingsProcedure:       platformAnyRole,

	publirasplatformv1connect.PlatformAuthServiceLoginProcedure:                                       platformOpen,
	publirasplatformv1connect.PlatformAuthServiceLogoutProcedure:                                      platformOpen,
	publirasplatformv1connect.PlatformAuthServiceVerifyMfaProcedure:                                   platformOpen,
	publirasplatformv1connect.PlatformAuthServiceGetMfaStatusProcedure:                                platformOpen,
	publirasplatformv1connect.PlatformAuthServiceStartMfaEnrollmentProcedure:                          platformOpen,
	publirasplatformv1connect.PlatformAuthServiceConfirmMfaEnrollmentProcedure:                        platformOpen,
	publirasplatformv1connect.PlatformAuthServiceDisableMfaProcedure:                                  platformOpen,
	publirasplatformv1connect.PlatformAuthServiceRegenerateMfaRecoveryCodesProcedure:                  platformOpen,
	publirasplatformv1connect.PlatformAuthServiceRequestPasswordResetProcedure:                        platformOpen,
	publirasplatformv1connect.PlatformAuthServiceVerifyPasswordResetTokenProcedure:                    platformOpen,
	publirasplatformv1connect.PlatformAuthServiceConfirmPasswordResetProcedure:                        platformOpen,
	publirasplatformv1connect.PlatformAuthServiceChangePasswordProcedure:                              platformOpen,
	publirasplatformv1connect.PlatformAuthServiceRequestEmailChangeProcedure:                          platformOpen,
	publirasplatformv1connect.PlatformAuthServiceVerifyEmailChangeTokenProcedure:                      platformOpen,
	publirasplatformv1connect.PlatformAuthServiceConfirmEmailChangeProcedure:                          platformOpen,
	publirasplatformv1connect.PlatformAuthServiceGetMeProcedure:                                       platformOpen,
	publirasplatformv1connect.PlatformAuthServiceReauthenticateProcedure:                              platformOpen,
	publirasplatformv1connect.PlatformAuthServiceListSignInProvidersProcedure:                         platformOpen,
	publirasplatformv1connect.PlatformAuthServiceLoginWithIdTokenProcedure:                            platformOpen,
	publirasplatformv1connect.PlatformAuthServiceSetUpSignInWithIdTokenProcedure:                      platformOpen,
	publirasplatformv1connect.PlatformAuthServiceListMyIdentitiesProcedure:                            platformOpen,
	publirasplatformv1connect.PlatformAuthServiceLinkIdentityProcedure:                                platformOpen,
	publirasplatformv1connect.PlatformAuthServiceUnlinkIdentityProcedure:                              platformOpen,
	publirasplatformv1connect.PlatformMailEventWebhookServiceProcessPlatformMailEventWebhookProcedure: platformOpen,
	publirasplatformv1connect.PlatformSetupServiceCheckSetupStatusProcedure:                           platformOpen,
	publirasplatformv1connect.PlatformSetupServiceCreateInitialUserProcedure:                          platformOpen,
}

// unclassifiedProcedureError refuses a procedure that is missing from
// [platformProcedures], or that is mounted behind the wrong interceptor for
// its entry there. Either is a mistake in this package, not in the call.
func (s *platformServer) unclassifiedProcedureError(ctx context.Context, procedure string) error {
	s.logger.ErrorContext(ctx, "refused a platform procedure without an authorization entry for its server", "procedure", procedure)
	return connect.NewError(connect.CodeInternal, "internal server error")
}

func ensurePlatformWriteRole(role string) error {
	switch role {
	case auth.RolePlatformOperator, auth.RolePlatformSuperAdmin:
		return nil
	default:
		return connect.NewError(connect.CodePermissionDenied, "platform write role required")
	}
}

func (s *platformServer) requirePlatformActor(ctx context.Context, headers *connect.Header) (platformActor, error) {
	if actor, ok := platformActorFromContext(ctx); ok {
		return actor, nil
	}
	_, user, role, err := s.authenticatePlatformSession(ctx, "", headers)
	if err != nil {
		return platformActor{}, err
	}
	return platformActor{UserID: user.ID, Role: role, Email: user.Email}, nil
}

// auditActor is the operator behind the call ctx serves, as the packages under
// internal/ file their audit entries.
func (s *platformServer) auditActor(ctx context.Context) (auditlog.PlatformActor, error) {
	headers := rpcmiddleware.RequestHeader(ctx)
	actor, err := s.requirePlatformActor(ctx, headers)
	if err != nil {
		return auditlog.PlatformActor{}, err
	}
	if err := actor.requirePerson(); err != nil {
		return auditlog.PlatformActor{}, err
	}
	return actor.audit(ctx), nil
}

// audit is a, as the packages under internal/ file their audit entries.
func (a platformActor) audit(ctx context.Context) auditlog.PlatformActor {
	return auditlog.PlatformActor{UserID: a.UserID, Role: a.Role, ClientIP: clientip.FromContext(ctx)}
}

func (s *platformServer) requirePlatformWriteActor(ctx context.Context, headers *connect.Header) (platformActor, error) {
	actor, err := s.requirePlatformActor(ctx, headers)
	if err != nil {
		return platformActor{}, err
	}
	if err := ensurePlatformWriteRole(actor.Role); err != nil {
		return platformActor{}, err
	}
	return actor, nil
}
