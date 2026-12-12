package emailsettings

import (
	"errors"
	"net/mail"
	"strings"

	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
)

// The fields [Validate] and [ValidateOptional] refuse, named as the settings
// RPCs name them.
const (
	FieldHost        = "host"
	FieldPort        = "port"
	FieldUsername    = "username"
	FieldPassword    = "password"
	FieldEncryption  = "encryption"
	FieldFromAddress = "from_address"
	FieldReplyTo     = "reply_to"
)

const (
	TestRecipientTypeUnspecified int32 = 0
	TestRecipientTypeSelf        int32 = 1
	TestRecipientTypeCustom      int32 = 2
)

var (
	ErrSecretManagerUnavailable = errors.New("secret manager is not configured")
	ErrPasswordRequired         = errors.New("password is required")
	// ErrPasswordWithoutUsername refuses a password there is no username to
	// send it with.
	ErrPasswordWithoutUsername = errors.New("username is required with a password")
	ErrInvalidRecipient        = errors.New("invalid recipient")
	// ErrUsernameWithoutEncryption refuses a username over a connection that is
	// not encrypted, which would carry the password in clear. Go's net/smtp
	// refuses to send it to any server but a loopback one, so such settings
	// could not sign in anywhere else either.
	ErrUsernameWithoutEncryption = errors.New("a username is sent only over tls or starttls; choose one of them, or clear the username")
	// ErrServerChanged refuses to send the saved password to a server other
	// than the one it was saved for.
	ErrServerChanged = errors.New("the saved password belongs to another server; give the password as well")
)

type SecretManager interface {
	EncryptString(b secretcrypto.Binding, plaintext string) (string, error)
	DecryptString(b secretcrypto.Binding, value string) (string, error)
}

type SMTPSettings struct {
	Host        string
	Port        int32
	Username    string
	Password    string
	Encryption  string
	FromName    string
	FromAddress string
	ReplyTo     string
	// Platform marks the operator's own settings, whose host may be at any
	// address. Every other settings are a tenant's, and the sender reaches
	// their host only at a public address or one the operator allowed.
	Platform bool
}

func Normalize(settings SMTPSettings) SMTPSettings {
	settings.Host = strings.TrimSpace(settings.Host)
	settings.Username = strings.TrimSpace(settings.Username)
	settings.Encryption = strings.ToLower(strings.TrimSpace(settings.Encryption))
	settings.FromName = strings.TrimSpace(settings.FromName)
	settings.FromAddress = strings.TrimSpace(settings.FromAddress)
	settings.ReplyTo = strings.TrimSpace(settings.ReplyTo)
	return settings
}

// WithTenantFromName names a tenant's own sender after the tenant when its
// settings leave the name empty, which is what the console promises beside the
// field. The platform's sender is not a tenant's and keeps no name.
func WithTenantFromName(settings SMTPSettings, tenantName string) SMTPSettings {
	if strings.TrimSpace(settings.FromName) == "" {
		settings.FromName = strings.TrimSpace(tenantName)
	}
	return settings
}

// Validate refuses settings that cannot send with a [*fielderr.Invalid] naming
// the field at fault. An empty username is a relay that takes no credentials,
// so requirePassword asks for a password only beside a username.
func Validate(settings SMTPSettings, requirePassword bool) error {
	settings = Normalize(settings)
	if settings.Host == "" {
		return invalid(FieldHost, "host is required")
	}
	if settings.Port < 1 || settings.Port > 65535 {
		return invalid(FieldPort, "port must be between 1 and 65535")
	}
	if settings.Username == "" && settings.Password != "" {
		return &fielderr.Invalid{Field: FieldUsername, Err: ErrPasswordWithoutUsername}
	}
	if requirePassword && settings.Username != "" && settings.Password == "" {
		return &fielderr.Invalid{Field: FieldPassword, Err: ErrPasswordRequired}
	}
	if !isSupportedEncryption(settings.Encryption) {
		return invalid(FieldEncryption, "encryption must be one of tls, starttls, none")
	}
	if err := requireEncryptionForUsername(settings); err != nil {
		return err
	}
	if !IsBareAddress(settings.FromAddress) {
		return invalid(FieldFromAddress, errFromAddress)
	}
	if settings.ReplyTo != "" && !IsBareAddress(settings.ReplyTo) {
		return invalid(FieldReplyTo, errReplyTo)
	}
	return nil
}

// ValidateOptional is [Validate] for settings any of whose fields may be left
// empty.
func ValidateOptional(settings SMTPSettings, hasPassword bool) error {
	settings = Normalize(settings)
	if settings.Port != 0 && (settings.Port < 1 || settings.Port > 65535) {
		return invalid(FieldPort, "port must be between 1 and 65535")
	}
	if settings.Encryption != "" && !isSupportedEncryption(settings.Encryption) {
		return invalid(FieldEncryption, "encryption must be one of tls, starttls, none")
	}
	if err := requireEncryptionForUsername(settings); err != nil {
		return err
	}
	if settings.FromAddress != "" && !IsBareAddress(settings.FromAddress) {
		return invalid(FieldFromAddress, errFromAddress)
	}
	if settings.ReplyTo != "" && !IsBareAddress(settings.ReplyTo) {
		return invalid(FieldReplyTo, errReplyTo)
	}
	if strings.TrimSpace(settings.Password) != "" && !hasPassword {
		return &fielderr.Invalid{Field: FieldPassword, Err: ErrPasswordRequired}
	}
	return nil
}

const (
	errFromAddress = "from_address must be a bare email address"
	errReplyTo     = "reply_to must be a bare email address"
)

// IsBareAddress reports whether value is one email address and nothing else:
// no display name, no angle brackets, and no comment, which mail.ParseAddress
// accepts and leaves out of the address it answers. The sender writes the
// from and reply-to addresses into the header as they are saved and gives the
// from address to MAIL FROM, so anything but the address itself would end up
// in the mail as written; the sender name has a field of its own.
func IsBareAddress(value string) bool {
	address, err := mail.ParseAddress(value)
	return err == nil && address.Name == "" && address.Address == value
}

// requireEncryptionForUsername refuses a username beside encryption none, on
// the encryption: the username is what the relay was saved to sign in with,
// and the encryption is what keeps its password from crossing the network in
// clear.
func requireEncryptionForUsername(settings SMTPSettings) error {
	if settings.Username != "" && settings.Encryption == "none" {
		return &fielderr.Invalid{Field: FieldEncryption, Err: ErrUsernameWithoutEncryption}
	}
	return nil
}

func invalid(field, msg string) error {
	return &fielderr.Invalid{Field: field, Err: errors.New(msg)}
}

func HasAnyValue(settings SMTPSettings, hasPassword bool) bool {
	settings = Normalize(settings)
	return settings.Host != "" ||
		settings.Port != 0 ||
		settings.Username != "" ||
		settings.Encryption != "" ||
		settings.FromName != "" ||
		settings.FromAddress != "" ||
		settings.ReplyTo != "" ||
		hasPassword
}

// EncryptUpdatedPassword answers the ciphertext a save of settings stores, and
// whether it holds one: a newly encrypted password, none, or the one saved
// beside saved. A replacement that repeats the password already sealed with
// the primary key keeps that ciphertext. The saved password is kept only for
// the server it was saved for, under the rule [ResolvePasswordForTest] applies,
// so a save that names another server has to state the password again or clear
// it. b is what the password is sealed for: the platform's settings or a
// tenant's.
func EncryptUpdatedPassword(settings, saved SMTPSettings, savedEncrypted string, mode secretupdate.Mode, newPassword string, mgr SecretManager, b secretcrypto.Binding) (string, bool, error) {
	resolved, err := secretupdate.Resolve(mode, newPassword, ErrPasswordRequired)
	if err != nil {
		return "", false, err
	}
	switch resolved {
	case secretupdate.Replace:
		decrypter, _ := mgr.(secretupdate.Decrypter)
		if secretupdate.KeepIfSame(resolved, newPassword, savedEncrypted, decrypter, b) == secretupdate.Unchanged {
			return savedEncrypted, true, nil
		}
		if mgr == nil {
			return "", false, ErrSecretManagerUnavailable
		}
		encrypted, err := mgr.EncryptString(b, newPassword)
		if err != nil {
			return "", false, err
		}
		return encrypted, true, nil
	case secretupdate.Clear:
		return "", false, nil
	}
	if savedEncrypted == "" {
		return "", false, nil
	}
	if err := keepsSaved(settings, saved); err != nil {
		return "", false, err
	}
	return savedEncrypted, true, nil
}

// ResolvePasswordForTest answers the password a test of settings sends: the one
// stated, none, or the one saved beside saved. The saved password is a secret
// the settings RPCs never answer with, so it goes only to the server it was
// saved for: a test that names another host, port, username, or encryption is
// refused with [ErrServerChanged] on the password until it states a password
// of its own, and one that names no username is refused as [Validate] would
// refuse the saved password beside it, without opening it.
func ResolvePasswordForTest(settings, saved SMTPSettings, savedEncrypted string, mode secretupdate.Mode, newPassword string, mgr SecretManager, b secretcrypto.Binding) (string, error) {
	resolved, err := secretupdate.Resolve(mode, newPassword, ErrPasswordRequired)
	if err != nil {
		return "", err
	}
	switch resolved {
	case secretupdate.Replace:
		return newPassword, nil
	case secretupdate.Clear:
		return "", nil
	}
	if strings.TrimSpace(savedEncrypted) == "" {
		return "", nil
	}
	if err := keepsSaved(settings, saved); err != nil {
		return "", err
	}
	return DecryptPassword(savedEncrypted, mgr, b)
}

// keepsSaved refuses settings the password saved beside saved may not go with:
// none without a username, and none on another server.
func keepsSaved(settings, saved SMTPSettings) error {
	if Normalize(settings).Username == "" {
		return &fielderr.Invalid{Field: FieldUsername, Err: ErrPasswordWithoutUsername}
	}
	if !SameServer(settings, saved) {
		return &fielderr.Invalid{Field: FieldPassword, Err: ErrServerChanged}
	}
	return nil
}

// SameServer reports whether a and b log in to the same server as the same
// user over the same encryption, which is what a saved password may be kept
// and sent for. Host names are compared without case, as DNS resolves them.
func SameServer(a, b SMTPSettings) bool {
	a, b = Normalize(a), Normalize(b)
	return strings.EqualFold(a.Host, b.Host) &&
		a.Port == b.Port &&
		a.Username == b.Username &&
		a.Encryption == b.Encryption
}

// DecryptPassword opens a stored password, sealed for b, answering an empty
// one for none: whether the settings need one is [Validate]'s to say.
func DecryptPassword(encrypted string, mgr SecretManager, b secretcrypto.Binding) (string, error) {
	if strings.TrimSpace(encrypted) == "" {
		return "", nil
	}
	if mgr == nil {
		return "", ErrSecretManagerUnavailable
	}
	return mgr.DecryptString(b, encrypted)
}

func ResolveRecipient(recipientType int32, customEmail, selfEmail string) (string, error) {
	switch recipientType {
	case TestRecipientTypeSelf:
		selfEmail = strings.TrimSpace(selfEmail)
		if _, err := mail.ParseAddress(selfEmail); err != nil {
			return "", ErrInvalidRecipient
		}
		return selfEmail, nil
	case TestRecipientTypeCustom:
		customEmail = strings.TrimSpace(customEmail)
		if _, err := mail.ParseAddress(customEmail); err != nil {
			return "", ErrInvalidRecipient
		}
		return customEmail, nil
	default:
		return "", ErrInvalidRecipient
	}
}

func isSupportedEncryption(value string) bool {
	switch value {
	case "tls", "starttls", "none":
		return true
	default:
		return false
	}
}
