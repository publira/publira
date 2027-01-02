package main

import (
	"context"
	"errors"
	"fmt"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/platformoperators"
	"github.com/publira/publira/server/internal/platformsignin"
)

var operatorGroup = commandGroup{
	name:    "operator",
	summary: "Recover the sign-in to the Platform Console where no operator can sign in",
	commands: []command{
		{name: "enable-password-sign-in", summary: "Turn the password sign-in to the Platform Console back on, for an install whose Google or Microsoft signs no one in", setup: setupOperatorEnablePasswordSignIn},
		{name: "reset-mfa", summary: "Remove an operator's multi-factor authentication, for one who lost the authenticator and every recovery code", setup: setupOperatorResetMFA},
		operatorUnlockSignInCommand,
	},
}

// operatorError names the flag behind what platformoperators refused.
func operatorError(err error) error {
	switch {
	case fielderr.Field(err) == platformoperators.FieldEmail:
		return fmt.Errorf("--email: %w", err)
	case errors.Is(err, platformoperators.ErrUserOrEmailRequired), errors.Is(err, platformoperators.ErrUserAndEmailBothSet):
		return fmt.Errorf("--user or --email: %w", err)
	}
	return err
}

func setupOperatorEnablePasswordSignIn(_ *commandFlags) func(context.Context, *commandEnv) error {
	return func(ctx context.Context, env *commandEnv) error {
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		config, err := platformsignin.Get(ctx, dbmodels.New(db))
		if err != nil {
			return err
		}
		if !config.PasswordSignInDisabled {
			_, err = fmt.Fprintln(env.stdout, "The password sign-in to the Platform Console is on already")
			return err
		}
		disabled := false
		// No secret manager: the save keeps both clients, and seals nothing.
		if _, err := platformsignin.Save(ctx, db, env.logger, nil, auditlog.SystemPlatformActor, platformsignin.SaveParams{
			PasswordDisabled: &disabled,
			ExpectedRevision: config.Revision,
		}); err != nil {
			return err
		}
		_, err = fmt.Fprintln(env.stdout, "Turned the password sign-in to the Platform Console on")
		return err
	}
}

func setupOperatorResetMFA(f *commandFlags) func(context.Context, *commandEnv) error {
	var params platformoperators.ResetMFAParams
	f.StringVar(&params.UserPublicID, "user", "", "the operator, by public ID")
	f.StringVar(&params.Email, "email", "", "the operator, by email address")
	return func(ctx context.Context, env *commandEnv) error {
		if err := params.Validate(); err != nil {
			return operatorError(err)
		}
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return fmt.Errorf("begin: %w", err)
		}
		defer tx.Rollback() //nolint:errcheck

		operator, err := platformoperators.ResetMFA(ctx, tx, env.logger, auditlog.SystemPlatformActor, params)
		if err != nil {
			return operatorError(err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit: %w", err)
		}
		_, err = fmt.Fprintf(env.stdout, "Removed multi-factor authentication from %s (%s)\n", operator.Email, operator.PublicID)
		return err
	}
}
