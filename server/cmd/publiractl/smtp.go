package main

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/platformsmtp"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
)

var smtpGroup = commandGroup{
	name:    "smtp",
	summary: "Save and test the SMTP settings the platform's mail is sent with",
	commands: []command{
		{name: "set", summary: "Save the flags given over the platform's SMTP settings, keeping every other one", setup: setupSMTPSet},
		{name: "show", summary: "Print the saved SMTP settings, without the password", setup: setupSMTPShow},
		{name: "test", summary: "Send a test message through the saved SMTP settings", setup: setupSMTPTest},
	},
}

// smtpFlags names the flag each refused field is given through.
var smtpFlags = map[string]string{
	emailsettings.FieldHost:          "--host",
	emailsettings.FieldPort:          "--port",
	emailsettings.FieldUsername:      "--username",
	emailsettings.FieldPassword:      "--password-stdin",
	emailsettings.FieldEncryption:    "--encryption",
	emailsettings.FieldFromAddress:   "--from-address",
	emailsettings.FieldReplyTo:       "--reply-to",
	platformsmtp.FieldRecipientEmail: "--to",
}

// smtpError names the flag behind what platformsmtp refused. A test of the
// saved settings takes none of them but --to, so only that one is named.
func smtpError(err error, test bool) error {
	field := fielderr.Field(err)
	if test && field != platformsmtp.FieldRecipientEmail {
		return err
	}
	if flag := smtpFlags[field]; flag != "" {
		return fmt.Errorf("%s: %w", flag, err)
	}
	return err
}

func setupSMTPSet(f *commandFlags) func(context.Context, *commandEnv) error {
	host := f.String("host", "", "the SMTP server's host")
	var port int32
	f.Func("port", "the SMTP server's port `number`", func(v string) (err error) {
		port, err = parseWholeNumber(v)
		return err
	})
	encryption := f.String("encryption", "", "how the connection is encrypted, one of tls, starttls, none")
	username := f.String("username", "", `the user the server is signed in to as; "" sends mail without signing in and removes the saved password`)
	fromAddress := f.String("from-address", "", "the address the platform's mail is sent from")
	replyTo := f.String("reply-to", "", `the address replies go to; "" sends them to the sender`)
	password := f.KeepableSecret("password", "SMTP password")
	named := func(err error) error {
		return password.refusal(err, emailsettings.FieldPassword, func(err error) error { return smtpError(err, false) })
	}
	return func(ctx context.Context, env *commandEnv) error {
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		// Nothing saved reads as the zero row, at revision 0.
		config, _, err := platformsmtp.Get(ctx, dbmodels.New(db))
		if err != nil {
			return err
		}
		// Only a flag given changes anything: the others keep what is saved,
		// and a revision moved on since this read refuses the save.
		settings := emailsettings.SMTPSettings{
			Host:        config.Host,
			Port:        config.Port,
			Username:    config.Username,
			Encryption:  config.Encryption,
			FromAddress: config.FromAddress,
			ReplyTo:     config.ReplyTo.String,
		}
		revision := config.Revision
		given := f.given()
		if given["host"] {
			settings.Host = *host
		}
		if given["port"] {
			settings.Port = port
		}
		if given["encryption"] {
			settings.Encryption = *encryption
		}
		if given["username"] {
			settings.Username = *username
		}
		if given["from-address"] {
			settings.FromAddress = *fromAddress
		}
		if given["reply-to"] {
			settings.ReplyTo = *replyTo
		}
		params := platformsmtp.SaveParams{Settings: settings, PasswordMode: secretupdate.Clear, ExpectedRevision: &revision}
		if err := params.Validate(); err != nil {
			return named(err)
		}
		// Without a username the worker sends without authenticating, so there
		// is no password to ask for or to encrypt, and a saved one is cleared.
		var secrets secretcrypto.SecretManager
		if strings.TrimSpace(settings.Username) != "" {
			manager, err := env.secretManager()
			if err != nil {
				return err
			}
			secrets = manager
			if params.Password, err = password.read(ctx, env.console); err != nil {
				return err
			}
			params.PasswordMode = secretupdate.Unchanged
			if params.Password != "" {
				params.PasswordMode = secretupdate.Replace
			}
		} else if password.given() {
			return named(&fielderr.Invalid{Field: emailsettings.FieldUsername, Err: emailsettings.ErrPasswordWithoutUsername})
		}

		refuseUnsealed(secrets, db)
		saved, err := platformsmtp.Save(ctx, db, env.logger, secrets, auditlog.SystemPlatformActor, params)
		if err != nil {
			return named(err)
		}
		_, err = fmt.Fprintf(env.stdout, "Saved the SMTP settings for %s:%d, revision %d\n", saved.Host, saved.Port, saved.Revision)
		return err
	}
}

func setupSMTPShow(_ *commandFlags) func(context.Context, *commandEnv) error {
	return func(ctx context.Context, env *commandEnv) error {
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		config, found, err := platformsmtp.Get(ctx, dbmodels.New(db))
		if err != nil {
			return err
		}
		if !found {
			_, err = fmt.Fprintln(env.stdout, "No SMTP settings are saved")
			return err
		}
		password := "not saved"
		if platformsmtp.HasPassword(config) {
			password = "saved"
		}
		username := config.Username
		if username == "" {
			username = "none"
		}
		replyTo := "the sender"
		if config.ReplyTo.Valid {
			replyTo = config.ReplyTo.String
		}
		var b strings.Builder
		fmt.Fprintf(&b, "Host:\t%s\n", config.Host)
		fmt.Fprintf(&b, "Port:\t%d\n", config.Port)
		fmt.Fprintf(&b, "Encryption:\t%s\n", config.Encryption)
		fmt.Fprintf(&b, "Username:\t%s\n", username)
		fmt.Fprintf(&b, "Password:\t%s\n", password)
		fmt.Fprintf(&b, "From address:\t%s\n", config.FromAddress)
		fmt.Fprintf(&b, "Reply-To:\t%s\n", replyTo)
		fmt.Fprintf(&b, "Revision:\t%d\n", config.Revision)
		fmt.Fprintf(&b, "Updated:\t%s\n", formatTime(config.UpdatedAt))
		return printTable(env.stdout, b.String())
	}
}

func setupSMTPTest(f *commandFlags) func(context.Context, *commandEnv) error {
	to := f.String("to", "", "the address to send the test message to")
	return func(ctx context.Context, env *commandEnv) error {
		// Saved settings for a relay that takes no credentials hold no
		// password, and test without the keys that would decrypt one.
		var secrets secretcrypto.SecretManager
		manager, err := env.secretManager()
		switch {
		case err == nil:
			secrets = manager
		case !errors.Is(err, errNoEncryptionKeys):
			return err
		}
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		refuseUnsealed(secrets, db)
		q := dbmodels.New(db)
		tester := platformsmtp.Tester{
			Encryptor: secrets,
			SMTP:      internalsmtp.NewClient(),
			Recorder:  auditlog.New(q, env.logger),
		}
		err = tester.SendSaved(ctx, q, auditlog.SystemPlatformActor, *to)
		if errors.Is(err, secretcrypto.ErrUnavailable) {
			return errNoEncryptionKeys
		}
		if err != nil {
			return smtpError(err, true)
		}
		_, err = fmt.Fprintf(env.stdout, "Sent the test message to %s\n", strings.TrimSpace(*to))
		return err
	}
}
