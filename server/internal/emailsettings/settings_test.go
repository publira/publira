package emailsettings

import (
	"errors"
	"testing"

	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
)

const encryptedSMTPPassword = "enc:v1:k1:nonce:ciphertext"

// smtpBinding is what encryptedSMTPPassword is sealed for.
var smtpBinding = secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword)

func TestDecryptPasswordNilManagerEncryptedEnvelope(t *testing.T) {
	_, err := DecryptPassword(encryptedSMTPPassword, nil, smtpBinding)
	if !errors.Is(err, ErrSecretManagerUnavailable) {
		t.Fatalf("DecryptPassword error = %v, want ErrSecretManagerUnavailable", err)
	}
}

// savedServer is the server encryptedSMTPPassword was saved for.
var savedServer = SMTPSettings{Host: "smtp.example.com", Port: 587, Username: "mailer", Encryption: "starttls"}

func TestResolvePasswordForTestNilManagerEncryptedEnvelope(t *testing.T) {
	_, err := ResolvePasswordForTest(savedServer, savedServer, encryptedSMTPPassword, secretupdate.Unchanged, "", nil, smtpBinding)
	if !errors.Is(err, ErrSecretManagerUnavailable) {
		t.Fatalf("ResolvePasswordForTest error = %v, want ErrSecretManagerUnavailable", err)
	}
}

// stubSecretManager opens every stored password as "saved-password".
type stubSecretManager struct{}

func (stubSecretManager) EncryptString(secretcrypto.Binding, string) (string, error) {
	return encryptedSMTPPassword, nil
}
func (stubSecretManager) DecryptString(secretcrypto.Binding, string) (string, error) {
	return "saved-password", nil
}

// The saved password goes only to the server it was saved for. A test that
// names another one has to state a password of its own, and a test that names
// no username sends none.
func TestResolvePasswordForTestSendsTheSavedPasswordOnlyToItsServer(t *testing.T) {
	with := func(change func(*SMTPSettings)) SMTPSettings {
		settings := savedServer
		change(&settings)
		return settings
	}
	for _, tc := range []struct {
		name     string
		settings SMTPSettings
		mode     secretupdate.Mode
		password string
		want     string
		field    string
		is       error
	}{
		{name: "the saved server", settings: savedServer, mode: secretupdate.Unchanged, want: "saved-password"},
		{name: "the saved server with no mode stated", settings: savedServer, mode: secretupdate.Unspecified, want: "saved-password"},
		{name: "the saved host in another case and padded", settings: with(func(s *SMTPSettings) { s.Host = " SMTP.Example.COM " }), mode: secretupdate.Unchanged, want: "saved-password"},
		{name: "another host", settings: with(func(s *SMTPSettings) { s.Host = "smtp.elsewhere.example" }), mode: secretupdate.Unchanged, field: FieldPassword, is: ErrServerChanged},
		{name: "another port", settings: with(func(s *SMTPSettings) { s.Port = 2525 }), mode: secretupdate.Unchanged, field: FieldPassword, is: ErrServerChanged},
		{name: "another username", settings: with(func(s *SMTPSettings) { s.Username = "someone-else" }), mode: secretupdate.Unchanged, field: FieldPassword, is: ErrServerChanged},
		{name: "another encryption", settings: with(func(s *SMTPSettings) { s.Encryption = "tls" }), mode: secretupdate.Unspecified, field: FieldPassword, is: ErrServerChanged},
		{name: "no username", settings: with(func(s *SMTPSettings) { s.Username = "" }), mode: secretupdate.Unchanged, field: FieldUsername, is: ErrPasswordWithoutUsername},
		{name: "another host with a password of its own", settings: with(func(s *SMTPSettings) { s.Host = "smtp.elsewhere.example" }), mode: secretupdate.Replace, password: "its-own-password", want: "its-own-password"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ResolvePasswordForTest(tc.settings, savedServer, encryptedSMTPPassword, tc.mode, tc.password, stubSecretManager{}, smtpBinding)
			if tc.is == nil {
				if err != nil || got != tc.want {
					t.Fatalf("ResolvePasswordForTest = %q, %v; want %q", got, err, tc.want)
				}
				return
			}
			if got != "" || !errors.Is(err, tc.is) || fielderr.Field(err) != tc.field {
				t.Fatalf("ResolvePasswordForTest = %q, %v on %q; want %v on %q", got, err, fielderr.Field(err), tc.is, tc.field)
			}
		})
	}
}

// With no password saved there is nothing to keep from another server, so the
// test goes out with none and Validate decides whether it needs one.
func TestResolvePasswordForTestWithNothingSaved(t *testing.T) {
	elsewhere := savedServer
	elsewhere.Host = "smtp.elsewhere.example"
	if got, err := ResolvePasswordForTest(elsewhere, SMTPSettings{}, "", secretupdate.Unchanged, "", nil, smtpBinding); got != "" || err != nil {
		t.Fatalf("ResolvePasswordForTest = %q, %v; want an empty password", got, err)
	}
}

// A save keeps the saved password only beside the server it was saved for. A
// save that names another one has to state the password again or clear it.
func TestEncryptUpdatedPasswordKeepsTheSavedPasswordOnlyForItsServer(t *testing.T) {
	with := func(change func(*SMTPSettings)) SMTPSettings {
		settings := savedServer
		change(&settings)
		return settings
	}
	elsewhere := with(func(s *SMTPSettings) { s.Host = "smtp.elsewhere.example" })
	for _, tc := range []struct {
		name     string
		settings SMTPSettings
		mode     secretupdate.Mode
		password string
		want     string
		field    string
		is       error
	}{
		{name: "the saved server", settings: savedServer, mode: secretupdate.Unchanged, want: encryptedSMTPPassword},
		{name: "the saved server with no mode stated", settings: savedServer, mode: secretupdate.Unspecified, want: encryptedSMTPPassword},
		{name: "the saved host in another case and padded", settings: with(func(s *SMTPSettings) { s.Host = " SMTP.Example.COM " }), mode: secretupdate.Unchanged, want: encryptedSMTPPassword},
		{name: "another host", settings: elsewhere, mode: secretupdate.Unchanged, field: FieldPassword, is: ErrServerChanged},
		{name: "another host with no mode stated", settings: elsewhere, mode: secretupdate.Unspecified, field: FieldPassword, is: ErrServerChanged},
		{name: "another port", settings: with(func(s *SMTPSettings) { s.Port = 2525 }), mode: secretupdate.Unchanged, field: FieldPassword, is: ErrServerChanged},
		{name: "another username", settings: with(func(s *SMTPSettings) { s.Username = "someone-else" }), mode: secretupdate.Unchanged, field: FieldPassword, is: ErrServerChanged},
		{name: "another encryption", settings: with(func(s *SMTPSettings) { s.Encryption = "tls" }), mode: secretupdate.Unchanged, field: FieldPassword, is: ErrServerChanged},
		{name: "no username", settings: with(func(s *SMTPSettings) { s.Username = "" }), mode: secretupdate.Unchanged, field: FieldUsername, is: ErrPasswordWithoutUsername},
		{name: "another host with the password stated", settings: elsewhere, mode: secretupdate.Replace, password: "its-own-password", want: "sealed:its-own-password"},
		{name: "another host with the password cleared", settings: elsewhere, mode: secretupdate.Clear},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, has, err := EncryptUpdatedPassword(tc.settings, savedServer, encryptedSMTPPassword, tc.mode, tc.password, sealingSecretManager{}, smtpBinding)
			if tc.is == nil {
				if err != nil || got != tc.want || has != (tc.want != "") {
					t.Fatalf("EncryptUpdatedPassword = %q, %v, %v; want %q", got, has, err, tc.want)
				}
				return
			}
			if got != "" || has || !errors.Is(err, tc.is) || fielderr.Field(err) != tc.field {
				t.Fatalf("EncryptUpdatedPassword = %q, %v, %v on %q; want %v on %q", got, has, err, fielderr.Field(err), tc.is, tc.field)
			}
		})
	}
}

// With no password saved there is nothing to keep, so a save of any server
// holds none.
func TestEncryptUpdatedPasswordWithNothingSaved(t *testing.T) {
	elsewhere := savedServer
	elsewhere.Host = "smtp.elsewhere.example"
	if got, has, err := EncryptUpdatedPassword(elsewhere, SMTPSettings{}, "", secretupdate.Unchanged, "", nil, smtpBinding); got != "" || has || err != nil {
		t.Fatalf("EncryptUpdatedPassword = %q, %v, %v; want no password", got, has, err)
	}
}

// sealingSecretManager seals a password as "sealed:" and the password, so a
// test can tell a new ciphertext from the saved one.
type sealingSecretManager struct{}

func (sealingSecretManager) EncryptString(b secretcrypto.Binding, plaintext string) (string, error) {
	return "sealed:" + plaintext, nil
}

func (sealingSecretManager) DecryptString(secretcrypto.Binding, string) (string, error) {
	return "saved-password", nil
}

func TestEncryptUpdatedPasswordRefusesABlankReplacementAsAPassword(t *testing.T) {
	_, _, err := EncryptUpdatedPassword(savedServer, savedServer, encryptedSMTPPassword, secretupdate.Replace, "   ", nil, smtpBinding)
	if !errors.Is(err, ErrPasswordRequired) {
		t.Fatalf("EncryptUpdatedPassword(replace, blank) error = %v, want ErrPasswordRequired", err)
	}
	_, err = ResolvePasswordForTest(savedServer, savedServer, encryptedSMTPPassword, secretupdate.Replace, "", nil, smtpBinding)
	if !errors.Is(err, ErrPasswordRequired) {
		t.Fatalf("ResolvePasswordForTest(replace, blank) error = %v, want ErrPasswordRequired", err)
	}
}

func TestValidateTakesNoUsernameForARelayWithoutCredentials(t *testing.T) {
	base := SMTPSettings{Host: "smtp.example.com", Port: 587, Encryption: "starttls", FromAddress: "no-reply@example.com"}
	with := func(username, password string) SMTPSettings {
		settings := base
		settings.Username, settings.Password = username, password
		return settings
	}

	for _, tc := range []struct {
		name            string
		settings        SMTPSettings
		requirePassword bool
		field           string
		is              error
	}{
		{name: "no username and no password", settings: with("", ""), requirePassword: true},
		{name: "a blank username", settings: with("   ", ""), requirePassword: true},
		{name: "a username and a password", settings: with("mailer", "password"), requirePassword: true},
		{name: "a username whose password is kept", settings: with("mailer", ""), requirePassword: false},
		{name: "a username with no password", settings: with("mailer", ""), requirePassword: true, field: FieldPassword, is: ErrPasswordRequired},
		{name: "a password with no username", settings: with("", "password"), requirePassword: false, field: FieldUsername, is: ErrPasswordWithoutUsername},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := Validate(tc.settings, tc.requirePassword)
			if tc.is == nil {
				if err != nil {
					t.Fatalf("Validate = %v, want nil", err)
				}
				return
			}
			if !errors.Is(err, tc.is) || fielderr.Field(err) != tc.field {
				t.Fatalf("Validate = %v on %q, want %v on %q", err, fielderr.Field(err), tc.is, tc.field)
			}
		})
	}
}

// A username is refused beside encryption none, on the encryption, whether or
// not its password is given: the password would cross the network in clear,
// and Go's net/smtp refuses to send it so to any server that is not a loopback
// one. A relay that takes no credentials still goes without encryption.
func TestValidateRefusesAUsernameWithoutEncryption(t *testing.T) {
	relay := SMTPSettings{Host: "smtp.internal.example", Port: 25, Encryption: "none", FromAddress: "no-reply@example.com"}
	if err := Validate(relay, true); err != nil {
		t.Fatalf("Validate(a relay without credentials over none) = %v, want nil", err)
	}
	if err := ValidateOptional(relay, false); err != nil {
		t.Fatalf("ValidateOptional(a relay without credentials over none) = %v, want nil", err)
	}

	for _, tc := range []struct {
		name     string
		settings SMTPSettings
	}{
		{name: "a username and a password", settings: SMTPSettings{Username: "mailer", Password: "password"}},
		{name: "a username whose password is kept", settings: SMTPSettings{Username: "mailer"}},
		{name: "a padded username and encryption in capitals", settings: SMTPSettings{Username: " mailer ", Password: "password", Encryption: " NONE "}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			settings := relay
			settings.Username, settings.Password = tc.settings.Username, tc.settings.Password
			if tc.settings.Encryption != "" {
				settings.Encryption = tc.settings.Encryption
			}
			if err := Validate(settings, false); !errors.Is(err, ErrUsernameWithoutEncryption) || fielderr.Field(err) != FieldEncryption {
				t.Fatalf("Validate = %v on %q, want %v on %q", err, fielderr.Field(err), ErrUsernameWithoutEncryption, FieldEncryption)
			}
			if err := ValidateOptional(settings, true); !errors.Is(err, ErrUsernameWithoutEncryption) || fielderr.Field(err) != FieldEncryption {
				t.Fatalf("ValidateOptional = %v on %q, want %v on %q", err, fielderr.Field(err), ErrUsernameWithoutEncryption, FieldEncryption)
			}
		})
	}

	// Settings that may leave fields empty are judged on what they state.
	for _, encryption := range []string{"", "starttls", "tls"} {
		settings := SMTPSettings{Username: "mailer", Encryption: encryption}
		if err := ValidateOptional(settings, true); err != nil {
			t.Fatalf("ValidateOptional(a username over %q) = %v, want nil", encryption, err)
		}
	}
}

// The from and reply-to addresses are written into the mail as they are
// saved, so each is taken only as an address alone: a display name, angle
// brackets, or a comment that mail.ParseAddress accepts around one is refused,
// on the field that carries it.
func TestValidateTakesTheFromAndReplyToAddressesAlone(t *testing.T) {
	base := SMTPSettings{Host: "smtp.example.com", Port: 587, Encryption: "starttls", FromAddress: "no-reply@example.com", ReplyTo: "desk@example.com"}
	if err := Validate(base, false); err != nil {
		t.Fatalf("Validate(bare addresses) = %v, want nil", err)
	}
	if err := ValidateOptional(base, false); err != nil {
		t.Fatalf("ValidateOptional(bare addresses) = %v, want nil", err)
	}
	padded := base
	padded.FromAddress, padded.ReplyTo = " no-reply@example.com ", " desk@example.com "
	if err := Validate(padded, false); err != nil {
		t.Fatalf("Validate(padded addresses) = %v, want the space trimmed and nil", err)
	}

	for name, value := range map[string]string{
		"a display name":        "Desk <desk@example.com>",
		"angle brackets":        "<desk@example.com>",
		"a comment":             "desk@example.com (Desk)",
		"a comment with breaks": "desk@example.com (\r\nX-Test: value)",
		"no address":            "desk",
	} {
		t.Run(name, func(t *testing.T) {
			for _, field := range []string{FieldFromAddress, FieldReplyTo} {
				settings := base
				if field == FieldFromAddress {
					settings.FromAddress = value
				} else {
					settings.ReplyTo = value
				}
				if err := Validate(settings, false); fielderr.Field(err) != field {
					t.Errorf("Validate(%s %q) = %v on %q, want it refused on %q", field, value, err, fielderr.Field(err), field)
				}
				if err := ValidateOptional(settings, false); fielderr.Field(err) != field {
					t.Errorf("ValidateOptional(%s %q) = %v on %q, want it refused on %q", field, value, err, fielderr.Field(err), field)
				}
			}
		})
	}
}

// No stored password and a cleared one are both an empty password, which
// Validate then judges against the username.
func TestAnAbsentPasswordResolvesToAnEmptyOne(t *testing.T) {
	if password, err := DecryptPassword("", nil, smtpBinding); password != "" || err != nil {
		t.Fatalf("DecryptPassword(empty) = %q, %v; want an empty password", password, err)
	}
	if password, err := ResolvePasswordForTest(savedServer, savedServer, encryptedSMTPPassword, secretupdate.Clear, "", nil, smtpBinding); password != "" || err != nil {
		t.Fatalf("ResolvePasswordForTest(clear) = %q, %v; want an empty password", password, err)
	}
}

func TestWithTenantFromNameFillsOnlyAnEmptySenderName(t *testing.T) {
	cases := []struct {
		name     string
		fromName string
		want     string
	}{
		{name: "empty", fromName: "", want: "Weekly Comics"},
		{name: "blank", fromName: "   ", want: "Weekly Comics"},
		{name: "saved", fromName: "Editorial Desk", want: "Editorial Desk"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := WithTenantFromName(SMTPSettings{FromName: tc.fromName}, " Weekly Comics ")
			if got.FromName != tc.want {
				t.Fatalf("FromName = %q, want %q", got.FromName, tc.want)
			}
		})
	}
}

// A test mail goes to the address alone, whichever recipient it is sent to.
func TestResolveRecipientDropsTheDisplayName(t *testing.T) {
	for _, tc := range []struct {
		name          string
		recipientType int32
		custom, self  string
	}{
		{name: "self", recipientType: TestRecipientTypeSelf, self: "Operator <operator@example.com>"},
		{name: "custom", recipientType: TestRecipientTypeCustom, custom: " Operator <operator@example.com> "},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ResolveRecipient(tc.recipientType, tc.custom, tc.self)
			if err != nil {
				t.Fatalf("ResolveRecipient: %v", err)
			}
			if got != "operator@example.com" {
				t.Fatalf("ResolveRecipient = %q, want operator@example.com", got)
			}
		})
	}
	if _, err := ResolveRecipient(TestRecipientTypeCustom, "operator", ""); !errors.Is(err, ErrInvalidRecipient) {
		t.Fatalf("ResolveRecipient of a non-address = %v, want %v", err, ErrInvalidRecipient)
	}
}
