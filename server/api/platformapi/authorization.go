package platformapi

import (
	"context"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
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
	publiraplatformv1connect.PlatformEmailSettingsServiceUpdatePlatformEmailSettingsProcedure:         platformWriteRole,
	publiraplatformv1connect.PlatformEmailSettingsServiceSendPlatformSmtpTestEmailProcedure:           platformWriteRole,
	publiraplatformv1connect.PlatformSettingsServiceUpdatePlatformSettingsProcedure:                   platformWriteRole,
	publiraplatformv1connect.PlatformPolicyServiceUpdatePlatformPolicyProcedure:                       platformWriteRole,
	publiraplatformv1connect.PlatformPolicyServiceUpdatePlatformRetentionDefaultsProcedure:            platformWriteRole,
	publiraplatformv1connect.PlatformSignInSettingsServiceUpdatePlatformSignInSettingsProcedure:       platformWriteRole,
	publiraplatformv1connect.PlatformStorageSettingsServiceUpdatePlatformStorageSettingsProcedure:     platformWriteRole,
	publiraplatformv1connect.PlatformStorageSettingsServiceTestPlatformStorageConnectionProcedure:     platformWriteRole,
	publiraplatformv1connect.PlatformSearchSettingsServiceUpdatePlatformSearchSettingsProcedure:       platformWriteRole,
	publiraplatformv1connect.PlatformSearchSettingsServiceTestPlatformSearchConnectionProcedure:       platformWriteRole,
	publiraplatformv1connect.PlatformWebPushSettingsServiceUpdatePlatformWebPushSubjectProcedure:      platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceCreateTenantProcedure:                               platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceUpdateTenantProcedure:                               platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceSuspendTenantProcedure:                              platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceResumeTenantProcedure:                               platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceDeleteTenantProcedure:                               platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceAddTenantMemberProcedure:                            platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceUpdateTenantMemberRoleProcedure:                     platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceRemoveTenantMemberProcedure:                         platformWriteRole,
	publiraplatformv1connect.PlatformMailEventSettingsServiceUpdatePlatformMailEventSettingsProcedure: platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceCreateTenantAdminInvitationProcedure:                platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceResendTenantAdminInvitationProcedure:                platformWriteRole,
	publiraplatformv1connect.PlatformTenantServiceCancelTenantAdminInvitationProcedure:                platformWriteRole,
	publiraplatformv1connect.PlatformUserServiceSuspendEndUserProcedure:                               platformWriteRole,
	publiraplatformv1connect.PlatformUserServiceUnsuspendEndUserProcedure:                             platformWriteRole,
	publiraplatformv1connect.PlatformUserServiceDeleteEndUserProcedure:                                platformWriteRole,
	publiraplatformv1connect.PlatformOperatorServiceCreateOperatorProcedure:                           platformWriteRole,
	publiraplatformv1connect.PlatformOperatorServiceUpdateOperatorRoleProcedure:                       platformWriteRole,
	publiraplatformv1connect.PlatformOperatorServiceSuspendOperatorProcedure:                          platformWriteRole,
	publiraplatformv1connect.PlatformOperatorServiceUnsuspendOperatorProcedure:                        platformWriteRole,
	publiraplatformv1connect.PlatformOperatorServiceDeactivateOperatorProcedure:                       platformWriteRole,

	publiraplatformv1connect.PlatformAuditLogServiceListAuditLogsProcedure:                           platformAnyRole,
	publiraplatformv1connect.PlatformAuditLogServiceExportAuditLogsProcedure:                         platformAnyRole,
	publiraplatformv1connect.PlatformDashboardServiceGetDashboardSummaryProcedure:                    platformAnyRole,
	publiraplatformv1connect.PlatformEmailSettingsServiceGetPlatformEmailSettingsProcedure:           platformAnyRole,
	publiraplatformv1connect.PlatformMailEventSettingsServiceListPlatformMailEventProvidersProcedure: platformAnyRole,
	publiraplatformv1connect.PlatformMailEventSettingsServiceGetPlatformMailEventSettingsProcedure:   platformAnyRole,
	publiraplatformv1connect.PlatformNotificationServiceListNotificationsProcedure:                   platformAnyRole,
	publiraplatformv1connect.PlatformNotificationServiceCountUnreadNotificationsProcedure:            platformAnyRole,
	publiraplatformv1connect.PlatformNotificationServiceMarkNotificationAsReadProcedure:              platformAnyRole,
	publiraplatformv1connect.PlatformNotificationServiceMarkAllNotificationsAsReadProcedure:          platformAnyRole,
	publiraplatformv1connect.PlatformOperatorServiceListOperatorsProcedure:                           platformAnyRole,
	publiraplatformv1connect.PlatformOperatorServiceGetOperatorProcedure:                             platformAnyRole,
	publiraplatformv1connect.PlatformPolicyServiceGetPlatformPolicyProcedure:                         platformAnyRole,
	publiraplatformv1connect.PlatformPolicyServiceGetPlatformRetentionDefaultsProcedure:              platformAnyRole,
	publiraplatformv1connect.PlatformSearchSettingsServiceGetPlatformSearchSettingsProcedure:         platformAnyRole,
	publiraplatformv1connect.PlatformSettingsServiceGetPlatformSettingsProcedure:                     platformAnyRole,
	publiraplatformv1connect.PlatformSignInSettingsServiceGetPlatformSignInSettingsProcedure:         platformAnyRole,
	publiraplatformv1connect.PlatformStorageSettingsServiceGetPlatformStorageSettingsProcedure:       platformAnyRole,
	publiraplatformv1connect.PlatformTenantServiceListTenantsProcedure:                               platformAnyRole,
	publiraplatformv1connect.PlatformTenantServiceGetTenantProcedure:                                 platformAnyRole,
	publiraplatformv1connect.PlatformTenantServiceListTenantMembersProcedure:                         platformAnyRole,
	publiraplatformv1connect.PlatformTenantServiceListTenantAdminInvitationsProcedure:                platformAnyRole,
	publiraplatformv1connect.PlatformUserServiceListEndUsersProcedure:                                platformAnyRole,
	publiraplatformv1connect.PlatformUserServiceGetEndUserProcedure:                                  platformAnyRole,
	publiraplatformv1connect.PlatformWebPushSettingsServiceGetPlatformWebPushSettingsProcedure:       platformAnyRole,

	publiraplatformv1connect.PlatformAuthServiceLoginProcedure:                                       platformOpen,
	publiraplatformv1connect.PlatformAuthServiceLogoutProcedure:                                      platformOpen,
	publiraplatformv1connect.PlatformAuthServiceVerifyMfaProcedure:                                   platformOpen,
	publiraplatformv1connect.PlatformAuthServiceGetMfaStatusProcedure:                                platformOpen,
	publiraplatformv1connect.PlatformAuthServiceStartMfaEnrollmentProcedure:                          platformOpen,
	publiraplatformv1connect.PlatformAuthServiceConfirmMfaEnrollmentProcedure:                        platformOpen,
	publiraplatformv1connect.PlatformAuthServiceDisableMfaProcedure:                                  platformOpen,
	publiraplatformv1connect.PlatformAuthServiceRegenerateMfaRecoveryCodesProcedure:                  platformOpen,
	publiraplatformv1connect.PlatformAuthServiceBeginPasskeyRegistrationProcedure:                    platformOpen,
	publiraplatformv1connect.PlatformAuthServiceFinishPasskeyRegistrationProcedure:                   platformOpen,
	publiraplatformv1connect.PlatformAuthServiceBeginPasskeyLoginProcedure:                           platformOpen,
	publiraplatformv1connect.PlatformAuthServiceFinishPasskeyLoginProcedure:                          platformOpen,
	publiraplatformv1connect.PlatformAuthServiceBeginPasskeyVerificationProcedure:                    platformOpen,
	publiraplatformv1connect.PlatformAuthServiceFinishPasskeyVerificationProcedure:                   platformOpen,
	publiraplatformv1connect.PlatformAuthServiceBeginPasskeyConfirmationProcedure:                    platformOpen,
	publiraplatformv1connect.PlatformAuthServiceListPasskeysProcedure:                                platformOpen,
	publiraplatformv1connect.PlatformAuthServiceRenamePasskeyProcedure:                               platformOpen,
	publiraplatformv1connect.PlatformAuthServiceDeletePasskeyProcedure:                               platformOpen,
	publiraplatformv1connect.PlatformAuthServiceRequestPasswordResetProcedure:                        platformOpen,
	publiraplatformv1connect.PlatformAuthServiceVerifyPasswordResetTokenProcedure:                    platformOpen,
	publiraplatformv1connect.PlatformAuthServiceConfirmPasswordResetProcedure:                        platformOpen,
	publiraplatformv1connect.PlatformAuthServiceChangePasswordProcedure:                              platformOpen,
	publiraplatformv1connect.PlatformAuthServiceRequestEmailChangeProcedure:                          platformOpen,
	publiraplatformv1connect.PlatformAuthServiceVerifyEmailChangeTokenProcedure:                      platformOpen,
	publiraplatformv1connect.PlatformAuthServiceConfirmEmailChangeProcedure:                          platformOpen,
	publiraplatformv1connect.PlatformAuthServiceGetMeProcedure:                                       platformOpen,
	publiraplatformv1connect.PlatformAuthServiceReauthenticateProcedure:                              platformOpen,
	publiraplatformv1connect.PlatformAuthServiceListSignInProvidersProcedure:                         platformOpen,
	publiraplatformv1connect.PlatformAuthServiceLoginWithIdTokenProcedure:                            platformOpen,
	publiraplatformv1connect.PlatformAuthServiceSetUpSignInWithIdTokenProcedure:                      platformOpen,
	publiraplatformv1connect.PlatformAuthServiceListMyIdentitiesProcedure:                            platformOpen,
	publiraplatformv1connect.PlatformAuthServiceLinkIdentityProcedure:                                platformOpen,
	publiraplatformv1connect.PlatformAuthServiceUnlinkIdentityProcedure:                              platformOpen,
	publiraplatformv1connect.PlatformMailEventWebhookServiceProcessPlatformMailEventWebhookProcedure: platformOpen,
	publiraplatformv1connect.PlatformSetupServiceCheckSetupStatusProcedure:                           platformOpen,
	publiraplatformv1connect.PlatformSetupServiceCreateInitialUserProcedure:                          platformOpen,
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
	user, role, err := s.authenticatePlatformSession(ctx, headers)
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
