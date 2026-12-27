package adminapi

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/emailsettings"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/testutil"
)

// relayOverride is a tenant override naming a relay over STARTTLS, with the
// credentials left to each case.
func relayOverride(tenant adminDBTenant, username string, mode publiratypesv1.SecretUpdateMode, password string) *publiraadminv1.UpdateTenantEmailSettingsRequest {
	return &publiraadminv1.UpdateTenantEmailSettingsRequest{
		Tenant:              tenant.tenantContext(),
		SmtpOverrideEnabled: true,
		Host:                "relay.tenant.example.com",
		Port:                25,
		Username:            username,
		PasswordUpdateMode:  mode,
		Password:            password,
		Encryption:          "starttls",
		FromAddress:         "mail@tenant.example.com",
	}
}

func updateDBTenantEmailSettings(env *adminDBEnv, tenant adminDBTenant, req *publiraadminv1.UpdateTenantEmailSettingsRequest) (*publiraadminv1.UpdateTenantEmailSettingsResponse, error) {
	return env.emailSettingsClient().UpdateTenantEmailSettings(testutil.WithBearer(context.Background(), tenant.token()), req)
}

func assertRefusedOn(t *testing.T, err error, field string, want error) {
	t.Helper()
	connectErr, ok := errors.AsType[*connect.Error](err)
	if !ok || connectErr.Code() != connect.CodeInvalidArgument {
		t.Fatalf("error = %v, want invalid_argument", err)
	}
	if got := violatedField(t, connectErr); got != field {
		t.Fatalf("violated field = %q, want %q", got, field)
	}
	if connectErr.Message() != want.Error() {
		t.Fatalf("message = %q, want %q", connectErr.Message(), want.Error())
	}
}

// A tenant's own SMTP server may be a relay that takes no credentials, saved
// with neither a username nor a password.
func TestDBTenantSMTPOverrideSavesWithoutCredentials(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	for _, mode := range []publiratypesv1.SecretUpdateMode{
		publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
		publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_CLEAR,
	} {
		resp, err := updateDBTenantEmailSettings(env, tenant, relayOverride(tenant, "", mode, ""))
		if err != nil {
			t.Fatalf("UpdateTenantEmailSettings(%v): %v", mode, err)
		}
		if got := resp.Settings; !got.SmtpOverrideEnabled || got.Username != "" || got.HasPassword {
			t.Fatalf("saved settings (%v) = %v, want the override on with no credentials", mode, got)
		}
	}
}

// A password has no username to be sent with, whether it is given with the
// save or kept from the one before.
func TestDBTenantSMTPOverrideRefusesAPasswordWithoutAUsername(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	_, err := updateDBTenantEmailSettings(env, tenant, relayOverride(tenant, "", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, "relay-password"))
	assertRefusedOn(t, err, emailsettings.FieldUsername, emailsettings.ErrPasswordWithoutUsername)

	if _, err := updateDBTenantEmailSettings(env, tenant, relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, "mailer-password")); err != nil {
		t.Fatalf("UpdateTenantEmailSettings(with credentials): %v", err)
	}
	_, err = updateDBTenantEmailSettings(env, tenant, relayOverride(tenant, "", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED, ""))
	assertRefusedOn(t, err, emailsettings.FieldUsername, emailsettings.ErrPasswordWithoutUsername)

	// Clearing the stored password is how saved credentials move to a relay
	// that takes none.
	resp, err := updateDBTenantEmailSettings(env, tenant, relayOverride(tenant, "", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_CLEAR, ""))
	if err != nil {
		t.Fatalf("UpdateTenantEmailSettings(clear): %v", err)
	}
	if resp.Settings.Username != "" || resp.Settings.HasPassword {
		t.Fatalf("saved settings = %v, want no credentials", resp.Settings)
	}
}

// A username is refused beside encryption none, on the encryption, whether or
// not the override is on, and a relay that takes no credentials is still saved
// without encryption.
func TestDBTenantSMTPOverrideRefusesAUsernameWithoutEncryption(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	for _, overrideEnabled := range []bool{true, false} {
		req := relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, "mailer-password")
		req.SmtpOverrideEnabled = overrideEnabled
		req.Encryption = "none"
		_, err := updateDBTenantEmailSettings(env, tenant, req)
		assertRefusedOn(t, err, emailsettings.FieldEncryption, emailsettings.ErrUsernameWithoutEncryption)
	}
	got, err := env.emailSettingsClient().GetTenantEmailSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantEmailSettingsRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("GetTenantEmailSettings: %v", err)
	}
	if got.Settings.Username != "" || got.Settings.HasPassword {
		t.Fatalf("saved settings = %v, want nothing saved", got.Settings)
	}

	relay := relayOverride(tenant, "", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_CLEAR, "")
	relay.Encryption = "none"
	if _, err := updateDBTenantEmailSettings(env, tenant, relay); err != nil {
		t.Fatalf("UpdateTenantEmailSettings(a relay over none): %v", err)
	}
}

// A username still needs the password it signs in with.
func TestDBTenantSMTPOverrideRefusesAUsernameWithoutAPassword(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	_, err := updateDBTenantEmailSettings(env, tenant, relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_CLEAR, ""))
	assertRefusedOn(t, err, emailsettings.FieldPassword, emailsettings.ErrPasswordRequired)
}

// The stored password is kept only for the server it was saved for, whether or
// not the override is on: a save that names another host, port, username, or
// encryption and states no password is refused on the password and leaves the
// settings as they were.
func TestDBTenantSMTPSaveOfAnotherServerKeepsTheStoredPassword(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	saved, err := updateDBTenantEmailSettings(env, tenant, relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, "mailer-password"))
	if err != nil {
		t.Fatalf("UpdateTenantEmailSettings(with credentials): %v", err)
	}

	for _, tc := range []struct {
		name   string
		change func(*publiraadminv1.UpdateTenantEmailSettingsRequest)
	}{
		{name: "another host", change: func(r *publiraadminv1.UpdateTenantEmailSettingsRequest) { r.Host = "relay.elsewhere.example" }},
		{name: "another port", change: func(r *publiraadminv1.UpdateTenantEmailSettingsRequest) { r.Port = 2525 }},
		{name: "another username", change: func(r *publiraadminv1.UpdateTenantEmailSettingsRequest) { r.Username = "someone-else" }},
		{name: "another encryption", change: func(r *publiraadminv1.UpdateTenantEmailSettingsRequest) { r.Encryption = "tls" }},
	} {
		for _, overrideEnabled := range []bool{true, false} {
			for _, mode := range []publiratypesv1.SecretUpdateMode{
				publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNSPECIFIED,
				publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
			} {
				req := relayOverride(tenant, "mailer", mode, "")
				req.SmtpOverrideEnabled = overrideEnabled
				tc.change(req)
				_, err := updateDBTenantEmailSettings(env, tenant, req)
				connectErr, ok := errors.AsType[*connect.Error](err)
				if !ok || connectErr.Code() != connect.CodeInvalidArgument || violatedField(t, connectErr) != emailsettings.FieldPassword {
					t.Fatalf("%s, override %v, %v: UpdateTenantEmailSettings = %v, want invalid_argument on password", tc.name, overrideEnabled, mode, err)
				}
			}
		}
	}
	got, err := env.emailSettingsClient().GetTenantEmailSettings(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantEmailSettingsRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("GetTenantEmailSettings: %v", err)
	}
	if !proto.Equal(got.Settings, saved.Settings) {
		t.Fatalf("settings = %v, want them left as %v", got.Settings, saved.Settings)
	}

	// The password stated again goes with the server it is saved beside.
	moved := relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, "mailer-password")
	moved.Host = "relay.elsewhere.example"
	resp, err := updateDBTenantEmailSettings(env, tenant, moved)
	if err != nil {
		t.Fatalf("UpdateTenantEmailSettings(another host with the password): %v", err)
	}
	if resp.Settings.Host != "relay.elsewhere.example" || !resp.Settings.HasPassword {
		t.Fatalf("saved settings = %v, want the other host with a password", resp.Settings)
	}
}

// storedTenantSMTP reads the tenant's row as the database holds it, with the
// stored password opened.
func storedTenantSMTP(t *testing.T, env *adminDBEnv, tenant adminDBTenant) (fromAddress, password string, revision int64) {
	t.Helper()

	var encrypted string
	if err := env.PG.DB.QueryRowContext(context.Background(),
		"SELECT from_address, password_encrypted, revision FROM tenant_smtp_config WHERE tenant_id = $1",
		tenant.Tenant.ID).Scan(&fromAddress, &encrypted, &revision); err != nil {
		t.Fatalf("read tenant_smtp_config: %v", err)
	}
	password, err := newAdminTestEncryptor(t).DecryptString(secretcrypto.ForTenant(tenant.Tenant.ID, secretcrypto.PurposeTenantSMTPPassword), encrypted)
	if err != nil {
		t.Fatalf("DecryptString: %v", err)
	}
	return fromAddress, password, revision
}

// A save carrying the revision it read is refused once another session has
// saved over it, and leaves the row as that session wrote it, the password it
// replaced included, rather than writing back the one it read.
func TestDBTenantSMTPSaveOverANewerOneIsRefused(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	first := relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, "first-password")
	first.ExpectedRevision = proto.Int64(0)
	read, err := updateDBTenantEmailSettings(env, tenant, first)
	if err != nil {
		t.Fatalf("UpdateTenantEmailSettings(first): %v", err)
	}

	newer := relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, "second-password")
	newer.ExpectedRevision = proto.Int64(read.Settings.Revision)
	saved, err := updateDBTenantEmailSettings(env, tenant, newer)
	if err != nil {
		t.Fatalf("UpdateTenantEmailSettings(newer): %v", err)
	}
	if saved.Settings.Revision <= read.Settings.Revision {
		t.Fatalf("revision after the newer save = %d, want past %d", saved.Settings.Revision, read.Settings.Revision)
	}

	for _, tc := range []struct {
		name     string
		revision int64
	}{
		{name: "the revision read before", revision: read.Settings.Revision},
		{name: "no settings expected", revision: 0},
	} {
		stale := relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED, "")
		stale.FromAddress = "stale@tenant.example.com"
		stale.ExpectedRevision = proto.Int64(tc.revision)
		_, err = updateDBTenantEmailSettings(env, tenant, stale)
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || !connectErrorHasReason(t, err, rpcerrors.ReasonTenantSettingsChanged) {
			t.Fatalf("%s: stale save error = %v, want failed_precondition with %s", tc.name, err, rpcerrors.ReasonTenantSettingsChanged)
		}
	}
	fromAddress, password, revision := storedTenantSMTP(t, env, tenant)
	if fromAddress != "mail@tenant.example.com" || password != "second-password" || revision != saved.Settings.Revision {
		t.Fatalf("stored = (%q, %q, %d), want the newer save's (mail@tenant.example.com, second-password, %d)", fromAddress, password, revision, saved.Settings.Revision)
	}

	// The previous release's console states no revision, and its save is not
	// checked.
	unchecked := relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED, "")
	unchecked.FromAddress = "unchecked@tenant.example.com"
	if _, err := updateDBTenantEmailSettings(env, tenant, unchecked); err != nil {
		t.Fatalf("UpdateTenantEmailSettings(no revision): %v", err)
	}
	if fromAddress, password, _ := storedTenantSMTP(t, env, tenant); fromAddress != "unchecked@tenant.example.com" || password != "second-password" {
		t.Fatalf("stored = (%q, %q), want (unchecked@tenant.example.com, second-password)", fromAddress, password)
	}
}

// A new password cannot be stored by a server started without the secret
// encryption keys, which is the operator's to put right rather than the
// caller's.
func TestDBTenantSMTPSaveWithoutEncryptionKeysIsAFailedPrecondition(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnvWith(t, &testStorageProvider{}, openMailGuard(), nil, nil, func(server *adminServer) {
		server.encryptor = nil
	})
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	_, err := updateDBTenantEmailSettings(env, tenant, relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, "mailer-password"))
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("UpdateTenantEmailSettings = %v, want failed_precondition", err)
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_smtp_config WHERE tenant_id = $1", tenant.Tenant.ID); got != 0 {
		t.Fatalf("rows saved = %d, want 0", got)
	}
}

// While the override is off, a field left empty keeps its stored value, so the
// console turning the override off, which posts none of the fields, keeps the
// settings for when it is turned back on. With the override on, a field left
// empty is stored empty.
func TestDBTenantSMTPSaveWithTheOverrideOffKeepsTheStoredValues(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	full := relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, "mailer-password")
	full.FromName = "Tenant Mail"
	full.ReplyTo = "reply@tenant.example.com"
	saved, err := updateDBTenantEmailSettings(env, tenant, full)
	if err != nil {
		t.Fatalf("UpdateTenantEmailSettings(override on): %v", err)
	}

	off, err := updateDBTenantEmailSettings(env, tenant, &publiraadminv1.UpdateTenantEmailSettingsRequest{
		Tenant:             tenant.tenantContext(),
		PasswordUpdateMode: publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
		ExpectedRevision:   proto.Int64(saved.Settings.Revision),
	})
	if err != nil {
		t.Fatalf("UpdateTenantEmailSettings(override off): %v", err)
	}
	want := proto.CloneOf(saved.Settings)
	want.SmtpOverrideEnabled = false
	want.Revision = off.Settings.Revision
	if !proto.Equal(off.Settings, want) || off.Settings.Revision <= saved.Settings.Revision {
		t.Fatalf("settings with the override off = %v, want %v at a later revision", off.Settings, want)
	}

	cleared := proto.CloneOf(full)
	cleared.PasswordUpdateMode = publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED
	cleared.Password = ""
	cleared.ReplyTo = ""
	cleared.ExpectedRevision = proto.Int64(off.Settings.Revision)
	on, err := updateDBTenantEmailSettings(env, tenant, cleared)
	if err != nil {
		t.Fatalf("UpdateTenantEmailSettings(override on again): %v", err)
	}
	if on.Settings.ReplyTo != "" || on.Settings.FromName != "Tenant Mail" || !on.Settings.HasPassword {
		t.Fatalf("settings with reply_to left empty = %v, want reply_to cleared and the rest kept", on.Settings)
	}
}

// A save that changes nothing, the password restated included, writes nothing:
// the revision stays where it was, so a save another session based on it still
// goes through, and no entry is filed for it.
func TestDBTenantSMTPSaveThatChangesNothingWritesNothing(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	saved, err := updateDBTenantEmailSettings(env, tenant, relayOverride(tenant, "mailer", publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE, "mailer-password"))
	if err != nil {
		t.Fatalf("UpdateTenantEmailSettings: %v", err)
	}
	for _, mode := range []publiratypesv1.SecretUpdateMode{
		publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_UNCHANGED,
		publiratypesv1.SecretUpdateMode_SECRET_UPDATE_MODE_REPLACE,
	} {
		req := relayOverride(tenant, "mailer", mode, "mailer-password")
		req.ExpectedRevision = proto.Int64(saved.Settings.Revision)
		again, err := updateDBTenantEmailSettings(env, tenant, req)
		if err != nil {
			t.Fatalf("UpdateTenantEmailSettings(%v, again): %v", mode, err)
		}
		if !proto.Equal(again.Settings, saved.Settings) {
			t.Fatalf("settings after saving them again (%v) = %v, want %v", mode, again.Settings, saved.Settings)
		}
	}
	if got := env.countRows(t, "SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'tenant_email_settings_updated'", tenant.Tenant.ID); got != 1 {
		t.Fatalf("entries filed = %d, want 1", got)
	}
}
