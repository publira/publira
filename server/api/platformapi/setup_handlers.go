package platformapi

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/platformconfig"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/rpcerrors"
)

func (s *platformServer) CheckSetupStatus(
	ctx context.Context,
	req *publiraplatformv1.CheckSetupStatusRequest,
) (*publiraplatformv1.CheckSetupStatusResponse, error) {
	queries := s.queriesFor(ctx)
	count, err := queries.CountPlatformUsers(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to count platform users", err)
	}
	saved, err := savedSignedOutSettings(ctx, queries)
	if err != nil {
		return nil, s.internalError(ctx, "failed to resolve the saved platform settings", err)
	}
	return &publiraplatformv1.CheckSetupStatusResponse{
		ConsoleName:    saved.GetConsoleName(),
		DefaultLocale:  saved.GetDefaultLocale(),
		HelpLinkPolicy: saved.GetHelpLinkPolicy(),
		SetupCompleted: count > 0,
	}, nil
}

// savedSignedOutSettings reports the stored platform settings a screen without
// a session renders with, the default locale, the Help link policy, and the
// Platform Console's name, or none of them when the settings row does not
// exist yet.
//
// Only the absent row answers no locale and no policy. The caller is an
// unauthenticated visitor on the setup screen, where a platform that has saved
// nothing is the normal state, and the console has to tell "the platform saved
// ja" from "nobody has saved anything" because only the second is a reason to
// fall back to what the visitor's browser asked for, or to link to no
// documentation of anyone's choosing. A row that exists and names no supported
// locale or Help link mode is neither: it is the same data fault
// GetPlatformSettings reports, and answering nothing would report it as a
// platform that never chose.
func savedSignedOutSettings(ctx context.Context, q Querier) (*publiraplatformv1.CheckSetupStatusResponse, error) {
	config, saved, err := platformconfig.Get(ctx, q)
	if err != nil || !saved {
		return nil, err
	}
	defaultLocale, err := locale.Resolve(config.DefaultLocale)
	if err != nil {
		return nil, err
	}
	helpLink, err := platformconfig.HelpLink(config)
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.CheckSetupStatusResponse{
		ConsoleName:    config.ConsoleName.String,
		DefaultLocale:  defaultLocale,
		HelpLinkPolicy: helpLinkPolicyToProto(helpLink),
	}, nil
}

func (s *platformServer) CreateInitialUser(
	ctx context.Context,
	req *publiraplatformv1.CreateInitialUserRequest,
) (*publiraplatformv1.CreateInitialUserResponse, error) {
	name := strings.TrimSpace(req.Name)
	email := strings.TrimSpace(req.Email)
	password := req.Password

	if name == "" || email == "" || strings.TrimSpace(password) == "" {
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "invalid_input")
		return nil, connect.NewError(connect.CodeInvalidArgument, "name, email, and password are required")
	}
	address, err := emailaddress.Parse(email)
	if err != nil {
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "invalid_email")
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid email address")
	}
	email = emailaddress.Normalize(address)
	if err := auth.CheckNewPassword(password, email); err != nil {
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "password_policy")
		return nil, rpcerrors.NewPasswordError(err, "password")
	}
	// The setup screen offers the supported locales and sends the one the
	// operator picked; there is no stored preference yet to fall back on, so an
	// absent or unsupported code is rejected rather than guessed at. The time
	// zone and the currency are checked as the platform settings save checks
	// them, before anything is written.
	defaults, err := platformconfig.InitialParams{
		DefaultLocale:   req.DefaultLocale,
		DefaultTimezone: req.DefaultTimezone,
		DefaultCurrency: req.DefaultCurrency,
		HelpLink:        helpLinkPolicyFromProto(req.GetHelpLinkPolicy()),
	}.Validate()
	if err != nil {
		reason := "invalid_locale"
		switch fielderr.Field(err) {
		case platformconfig.FieldDefaultTimezone:
			reason = "invalid_timezone"
		case platformconfig.FieldDefaultCurrency:
			reason = "invalid_currency"
		case platformconfig.FieldHelpLinkMode, platformconfig.FieldHelpLinkBaseURL:
			reason = "invalid_help_link_policy"
		}
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", reason)
		return nil, rpcerrors.FromFieldError(err)
	}

	// Fast path: refuse a finished setup before paying for the password hash.
	// The authoritative check is repeated under the lock below.
	count, err := s.queriesFor(ctx).CountPlatformUsers(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to count platform users", err)
	}
	if count > 0 {
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "already_setup")
		return nil, connect.NewError(connect.CodeAlreadyExists, "setup already completed")
	}

	passwordHash, err := auth.HashPassword(password)
	if err != nil {
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "password_hash_failed")
		return nil, s.internalError(ctx, "failed to hash the initial operator password", err)
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin initial user transaction", err)
	}
	defer tx.Rollback() //nolint:errcheck

	txq := dbmodels.New(tx)

	// Two setups that both passed the fast path would otherwise both create an
	// operator, so the loser waits here and then sees the winner's commit.
	if err := txq.LockPlatformInitialSetup(ctx); err != nil {
		return nil, s.internalDBError(ctx, "failed to lock initial setup", err)
	}
	count, err = txq.CountPlatformUsers(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to count platform users", err)
	}
	if count > 0 {
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "already_setup")
		return nil, connect.NewError(connect.CodeAlreadyExists, "setup already completed")
	}

	userID, err := uuid.NewV7()
	if err != nil {
		return nil, s.internalError(ctx, "failed to generate the initial operator ID", err)
	}
	user, err := publicid.InsertTx(ctx, tx, func(publicID string) (dbmodels.PlatformUser, error) {
		return txq.CreatePlatformUser(ctx, dbmodels.CreatePlatformUserParams{
			ID:           userID,
			PublicID:     publicID,
			Email:        email,
			PasswordHash: passwordHash,
			Name:         name,
		})
	})
	if err != nil {
		if dberr.IsUniqueViolation(err) {
			auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "already_setup")
			return nil, connect.NewError(connect.CodeAlreadyExists, "setup already completed")
		}
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "user_creation_failed")
		return nil, s.internalDBError(ctx, "failed to create initial platform user", err)
	}
	_, err = txq.CreatePlatformUserRole(ctx, dbmodels.CreatePlatformUserRoleParams{
		ID:             uuid.Must(uuid.NewV7()),
		PlatformUserID: userID,
		Role:           rolePlatformSuperAdmin,
	})
	if err != nil {
		if dberr.IsUniqueViolation(err) {
			auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "already_setup")
			return nil, connect.NewError(connect.CodeAlreadyExists, "setup already completed")
		}
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "platform_role_creation_failed")
		return nil, s.internalDBError(ctx, "failed to create initial platform user role", err, "platform_user_id", userID.String())
	}

	// Nobody is signed in yet, so the entries of the setup are filed under the
	// operator it creates: an entry without an operator reads as a change made
	// from publiractl.
	actor := platformActor{UserID: userID, Role: rolePlatformSuperAdmin}

	// The chosen locale, time zone, currency, and Help link policy become the
	// platform settings in the same transaction, so a platform that has an administrator always
	// has a language to render in.
	if _, err := platformconfig.SaveInitial(ctx, txq, s.logger, actor.audit(ctx), defaults, revalidate.RecordSiteDrop); err != nil {
		if errors.Is(err, platformconfig.ErrDefaultCurrencyLocked) {
			auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "platform_currency_locked")
			return nil, connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
		}
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "platform_defaults_save_failed")
		return nil, s.internalDBError(ctx, "failed to save the initial platform defaults", err, "platform_user_id", userID.String())
	}

	// After the defaults, whose save can still refuse the setup: the entry goes
	// to the process log as it is written, and a rollback does not take that
	// line back.
	if err := s.writeOperatorEntry(ctx, txq, actor, "operator_created", userID, operatorRoleReason("", rolePlatformSuperAdmin)); err != nil {
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "audit_entry_failed")
		return nil, err
	}

	if err := tx.Commit(); err != nil {
		auth.AuditEvent(ctx, "platform_initial_setup", "failure", "", "", "transaction_commit_failed")
		return nil, s.internalDBError(ctx, "failed to commit initial user transaction", err, "platform_user_id", userID.String())
	}

	auth.AuditEvent(ctx, "platform_initial_setup", "success", "", user.PublicID, "")
	return &publiraplatformv1.CreateInitialUserResponse{}, nil
}
