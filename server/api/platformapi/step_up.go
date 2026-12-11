package platformapi

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/mfaflow"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	publirasplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publirasplatformv1connect"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

// StepUpHeader carries the token Reauthenticate answers, beside the session's
// Authorization header, to the procedures in stepUpProcedures. It is the
// header the admin API reads its own step-up from.
const StepUpHeader = "Publira-Step-Up"

// auditActionReauthenticated records an operator's re-authentication, and
// every refusal of one.
const auditActionReauthenticated = "operator_reauthenticated"

// stepUpProcedures are the RPCs a session alone does not admit, each with the
// least role its handler admits: they also take a step-up token, which
// Reauthenticate answers for the operator's password or a code from their
// authenticator. A session of a weaker role is let through to the handler's
// own refusal rather than asked for a password that would not admit it. The
// rule for which RPC belongs here is in server/AGENTS.md.
// TestStepUpProceduresMatchTheirProtoComments keeps the list and the
// "Requires a recent re-authentication." line of each RPC's proto comment in
// step, and keeps every one a write out of reach of the service token.
var stepUpProcedures = map[string]string{
	// A platform role, and what it may do.
	publirasplatformv1connect.PlatformOperatorServiceCreateOperatorProcedure:     auth.RolePlatformSuperAdmin,
	publirasplatformv1connect.PlatformOperatorServiceUpdateOperatorRoleProcedure: auth.RolePlatformSuperAdmin,
	// A tenant console role, given at once, by invitation, or with a new
	// tenant, and the hosts its sign-in links point at.
	publirasplatformv1connect.PlatformTenantServiceCreateTenantProcedure:                auth.RolePlatformOperator,
	publirasplatformv1connect.PlatformTenantServiceUpdateTenantProcedure:                auth.RolePlatformOperator,
	publirasplatformv1connect.PlatformTenantServiceAddTenantMemberProcedure:             auth.RolePlatformOperator,
	publirasplatformv1connect.PlatformTenantServiceUpdateTenantMemberRoleProcedure:      auth.RolePlatformOperator,
	publirasplatformv1connect.PlatformTenantServiceCreateTenantAdminInvitationProcedure: auth.RolePlatformOperator,
	// The credentials the install holds with the services its mail, its
	// files, and its search index go through.
	publirasplatformv1connect.PlatformEmailSettingsServiceUpdatePlatformEmailSettingsProcedure:     auth.RolePlatformOperator,
	publirasplatformv1connect.PlatformStorageSettingsServiceUpdatePlatformStorageSettingsProcedure: auth.RolePlatformOperator,
	publirasplatformv1connect.PlatformSearchSettingsServiceUpdatePlatformSearchSettingsProcedure:   auth.RolePlatformOperator,
	// What protects every account of the install, and how long its records
	// are kept.
	publirasplatformv1connect.PlatformPolicyServiceUpdatePlatformPolicyProcedure:            auth.RolePlatformOperator,
	publirasplatformv1connect.PlatformPolicyServiceUpdatePlatformRetentionDefaultsProcedure: auth.RolePlatformOperator,
	// What cannot be given back once it is gone.
	publirasplatformv1connect.PlatformTenantServiceDeleteTenantProcedure:         auth.RolePlatformSuperAdmin,
	publirasplatformv1connect.PlatformUserServiceDeleteEndUserProcedure:          auth.RolePlatformOperator,
	publirasplatformv1connect.PlatformOperatorServiceDeactivateOperatorProcedure: auth.RolePlatformSuperAdmin,
}

// platformRoleAtLeast reports whether role admits what least admits.
func platformRoleAtLeast(role, least string) bool {
	switch least {
	case auth.RolePlatformOperator:
		return role == auth.RolePlatformOperator || role == auth.RolePlatformSuperAdmin
	case auth.RolePlatformSuperAdmin:
		return role == auth.RolePlatformSuperAdmin
	default:
		return false
	}
}

func reauthenticationRequiredError(err error) error {
	return rpcerrors.NewErrorInfoError(connect.CodePermissionDenied, err, rpcerrors.ReasonReauthenticationRequired)
}

// checkStepUp refuses a request to a procedure in stepUpProcedures whose
// step-up token is not one earned on the session claims holds. A request
// that sends none is still taken on the session alone, so a console that does
// not ask for the token yet keeps working.
func (s *platformServer) checkStepUp(procedure, role string, claims *auth.AccessTokenClaims, headers *connect.Header) error {
	least, ok := stepUpProcedures[procedure]
	if !ok || !platformRoleAtLeast(role, least) {
		return nil
	}
	token := strings.TrimSpace(headers.Get(StepUpHeader))
	if token == "" {
		return nil
	}
	if err := s.tokens.VerifyPlatformStepUpToken(token, claims); err != nil {
		return reauthenticationRequiredError(err)
	}
	return nil
}

// Reauthenticate exchanges the operator's password, or a code from their
// authenticator, for a step-up token bound to the session it was sent on.
func (s *platformServer) Reauthenticate(
	ctx context.Context,
	req *publirasplatformv1.PlatformAuthServiceReauthenticateRequest,
) (*publirasplatformv1.PlatformAuthServiceReauthenticateResponse, error) {
	user, role, claims, err := s.verifyPlatformSession(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		auth.AuditEvent(ctx, auditActionReauthenticated, "failure", "", "", "invalid_session")
		return nil, err
	}
	sessionID, _, ok := claims.SessionID()
	if !ok {
		// A session from before access tokens carried an id has nothing a
		// step-up could be bound to; signing in again issues one that does.
		return nil, invalidSessionError()
	}
	acct := s.operatorMfaAccount(operatorMfaActor{User: user, Role: role})
	refuse := func(reason string, err error) error {
		acct.Audit(ctx, auditActionReauthenticated, auditlog.OutcomeFailure, reason)
		return err
	}

	password := req.GetPassword()
	code := strings.TrimSpace(req.GetCode())
	var factor string
	switch {
	case strings.TrimSpace(password) != "" && code != "":
		return nil, refuse("invalid_input", connect.NewError(connect.CodeInvalidArgument, "send either password or code, not both"))
	case strings.TrimSpace(password) != "":
		if err := s.login.ChargeStepUp(ctx, loginguard.PlatformScope, user.ID.String()); err != nil {
			return nil, refuse("password_rate_limited", err)
		}
		if !auth.VerifyPassword(password, user.PasswordHash) {
			return nil, refuse("invalid_password", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid password"), "password"))
		}
		s.login.ClearStepUp(ctx, loginguard.PlatformScope, user.ID.String())
		factor = "password"
	case code != "":
		factors, err := mfaflow.FactorsOf(ctx, acct, acct.Queries(ctx))
		if err != nil {
			return nil, err
		}
		if !factors.TotpEnabled() {
			return nil, refuse("no_second_factor", connect.NewError(connect.CodeFailedPrecondition, "the operator holds no authenticator"))
		}
		// A recovery code counts, as it does for DisableMfa: an operator whose
		// authenticator is gone has to be able to take it off.
		outcome, err := mfaflow.CheckCode(ctx, acct, &factors.Totp, code, true)
		if err != nil {
			return nil, refuse(outcome.Reason, err)
		}
		factor = mfaflow.FactorTotp
		if outcome.RecoveryUsed {
			factor = mfaflow.FactorRecoveryCode
		}
	default:
		return nil, refuse("invalid_input", connect.NewError(connect.CodeInvalidArgument, "password or code is required"))
	}

	token, expiresAt, err := s.tokens.IssuePlatformStepUpToken(user.PublicID, sessionID, claims.CredentialsVersion, time.Now())
	if err != nil {
		return nil, s.internalError(ctx, "failed to issue a step-up token", err, "platform_user_id", user.ID.String())
	}
	acct.Audit(ctx, auditActionReauthenticated, auditlog.OutcomeSuccess, factor)
	return &publirasplatformv1.PlatformAuthServiceReauthenticateResponse{
		StepUpToken: &publirattypesv1.AccessToken{
			Token:     token,
			ExpiresAt: auth.FormatExpiresAt(expiresAt),
		},
	}, nil
}
