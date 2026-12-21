// Package emailrejection holds the email addresses a tenant refuses at reader
// sign-up and at an email change, a reader's or a member of staff's alike: the
// disposable-domain list the platform policy names, which the tenant switches
// on, and the addresses and domains the tenant lists itself.
//
// An entry with an @ is an address and any other is a domain. A domain entry
// refuses the domain and every subdomain of it. An address entry is compared
// with the address being checked in the form emailaddress.Canonical answers for
// both, the one that also decides whether an account already holds an inbox,
// so a refused mailbox cannot come back with a sub-address tag added. The form
// is for the comparison only: the address a reader signs up with is stored and
// mailed with its tag, in the form emailaddress.Normalize answers.
package emailrejection

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"
	"golang.org/x/net/idna"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/disposabledomains"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/rpcerrors"
)

const (
	// MaxEntries bounds the tenant's own list. Every sign-up reads the whole
	// list, and a list a tenant curates by hand to name an abusive address or
	// a domain it will not serve stays far below this.
	MaxEntries = 1000
	// maxEntryLength is the longest address SMTP carries, and so the longest
	// entry that could ever match one.
	maxEntryLength = 254
	// maxLocalLength is the longest local part SMTP carries.
	maxLocalLength = 64

	// ActionSettingsUpdated is the audit action of a change to the settings.
	ActionSettingsUpdated = "tenant_email_rejection_settings_updated"
)

var (
	// ErrInvalidEntry refuses an entry that is neither an address nor a domain
	// of two labels or more.
	ErrInvalidEntry = errors.New("an entry must be an email address or a domain")
	// ErrTooManyEntries refuses a list longer than MaxEntries.
	ErrTooManyEntries   = fmt.Errorf("at most %d entries may be listed", MaxEntries)
	ErrRevisionConflict = errors.New("email rejection settings have changed since they were read")
)

// Settings is what a tenant refuses.
type Settings struct {
	// Revision is zero when the tenant has never saved the setting.
	Revision int64
	// RejectDisposableDomains applies the disposable-domain list the platform
	// policy names. It refuses nothing on a platform that names none.
	RejectDisposableDomains bool
	// Entries are the addresses and domains the tenant refuses, normalized by
	// NormalizeEntries and in lexical order.
	Entries []string
}

// Verdict is what Check found an address to be.
type Verdict int

const (
	// Accepted is an address the tenant does not refuse.
	Accepted Verdict = iota
	// Listed is an address that matches one of the tenant's own entries.
	Listed
	// Disposable is an address on a domain the disposable-domain list names,
	// for a tenant that has the list switched on.
	Disposable
)

// Querier reads the settings.
type Querier interface {
	GetTenantEmailRejectionSettings(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantEmailRejectionSetting, error)
	ListTenantEmailRejectionEntries(ctx context.Context, tenantID uuid.UUID) ([]string, error)
}

// Writer writes the settings. Update issues several statements, so it is
// handed the querier of a transaction.
type Writer interface {
	Querier
	UpsertTenantEmailRejectionSettings(ctx context.Context, arg dbmodels.UpsertTenantEmailRejectionSettingsParams) (dbmodels.TenantEmailRejectionSetting, error)
	LockTenantEmailRejectionSettings(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantEmailRejectionSetting, error)
	InsertTenantEmailRejectionSettings(ctx context.Context, arg dbmodels.InsertTenantEmailRejectionSettingsParams) (dbmodels.TenantEmailRejectionSetting, error)
	UpdateTenantEmailRejectionSettings(ctx context.Context, arg dbmodels.UpdateTenantEmailRejectionSettingsParams) (dbmodels.TenantEmailRejectionSetting, error)
	DeleteTenantEmailRejectionEntries(ctx context.Context, tenantID uuid.UUID) error
	InsertTenantEmailRejectionEntries(ctx context.Context, arg dbmodels.InsertTenantEmailRejectionEntriesParams) error
}

// DisposableList answers whether a domain is disposable;
// *disposabledomains.List is the one the server uses.
type DisposableList interface {
	IsDisposable(ctx context.Context, domain string) (bool, error)
}

// Get reads the tenant's settings. A tenant that has saved nothing refuses
// nothing.
func Get(ctx context.Context, q Querier, tenantID uuid.UUID) (Settings, error) {
	var settings Settings
	row, err := q.GetTenantEmailRejectionSettings(ctx, tenantID)
	switch {
	case err == nil:
		settings.RejectDisposableDomains = row.RejectDisposableDomains
		settings.Revision = row.Revision
	case !errors.Is(err, sql.ErrNoRows):
		return Settings{}, fmt.Errorf("read the email rejection settings: %w", err)
	}
	entries, err := q.ListTenantEmailRejectionEntries(ctx, tenantID)
	if err != nil {
		return Settings{}, fmt.Errorf("read the email rejection entries: %w", err)
	}
	settings.Entries = entries
	return settings, nil
}

// Update replaces the tenant's settings with settings, whose entries it
// normalizes first, answers what is stored, and reports whether the save
// changed it. A save that leaves the switch and the list as they are writes
// nothing and keeps the revision.
//
// The settings row is locked before the comparison, so a concurrent save
// cannot change the settings between it and the commit and leave a save
// skipped as unchanged answering values no longer stored. A tenant with no row
// has nothing to lock, and its first save inserts the row, which the upsert
// does safely on its own and the insert refuses as a revision conflict.
func Update(ctx context.Context, q Writer, tenantID uuid.UUID, settings Settings, expectedRevision *int64) (Settings, bool, error) {
	entries, err := NormalizeEntries(settings.Entries)
	if err != nil {
		return Settings{}, false, err
	}
	current, err := q.LockTenantEmailRejectionSettings(ctx, tenantID)
	stored := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Settings{}, false, fmt.Errorf("lock the email rejection settings: %w", err)
	}
	if expectedRevision != nil && current.Revision != *expectedRevision {
		return Settings{}, false, ErrRevisionConflict
	}
	// Entries are only ever written beside the settings row, so a tenant
	// without one has none. Reading them anyway could see those of a concurrent
	// first save that committed after the lock found no row, and take this save
	// for one that changes nothing instead of refusing it as that save's
	// conflict.
	var currentEntries []string
	if stored {
		currentEntries, err = q.ListTenantEmailRejectionEntries(ctx, tenantID)
		if err != nil {
			return Settings{}, false, fmt.Errorf("read the email rejection entries: %w", err)
		}
		// Sorted here rather than trusted to the query's ORDER BY, whose
		// collation need not order the entries as NormalizeEntries does.
		slices.Sort(currentEntries)
	}
	if current.RejectDisposableDomains == settings.RejectDisposableDomains && slices.Equal(currentEntries, entries) {
		return Settings{RejectDisposableDomains: current.RejectDisposableDomains, Entries: entries, Revision: current.Revision}, false, nil
	}

	var row dbmodels.TenantEmailRejectionSetting
	switch {
	case stored:
		row, err = q.UpdateTenantEmailRejectionSettings(ctx, dbmodels.UpdateTenantEmailRejectionSettingsParams{
			TenantID: tenantID, RejectDisposableDomains: settings.RejectDisposableDomains,
		})
	case expectedRevision == nil:
		row, err = q.UpsertTenantEmailRejectionSettings(ctx, dbmodels.UpsertTenantEmailRejectionSettingsParams{
			TenantID: tenantID, RejectDisposableDomains: settings.RejectDisposableDomains,
		})
	default:
		row, err = q.InsertTenantEmailRejectionSettings(ctx, dbmodels.InsertTenantEmailRejectionSettingsParams{
			TenantID: tenantID, RejectDisposableDomains: settings.RejectDisposableDomains,
		})
	}
	if err != nil {
		if expectedRevision != nil && dberr.IsUniqueViolation(err) {
			return Settings{}, false, ErrRevisionConflict
		}
		return Settings{}, false, fmt.Errorf("write the email rejection settings: %w", err)
	}
	if err := q.DeleteTenantEmailRejectionEntries(ctx, tenantID); err != nil {
		return Settings{}, false, fmt.Errorf("clear the email rejection entries: %w", err)
	}
	if len(entries) > 0 {
		if err := q.InsertTenantEmailRejectionEntries(ctx, dbmodels.InsertTenantEmailRejectionEntriesParams{
			TenantID: tenantID,
			Entries:  entries,
		}); err != nil {
			return Settings{}, false, fmt.Errorf("write the email rejection entries: %w", err)
		}
	}
	return Settings{RejectDisposableDomains: row.RejectDisposableDomains, Entries: entries, Revision: row.Revision}, true, nil
}

// Check answers whether the tenant refuses address, which must be a bare
// address as mail.ParseAddress answers it. The tenant's own entries are
// checked first, and the disposable-domain list only while the tenant has it
// switched on.
func Check(ctx context.Context, q Querier, list DisposableList, tenantID uuid.UUID, address string) (Verdict, error) {
	settings, err := Get(ctx, q, tenantID)
	if err != nil {
		return Accepted, err
	}
	if Matches(settings.Entries, address) {
		return Listed, nil
	}
	if !settings.RejectDisposableDomains || list == nil {
		return Accepted, nil
	}
	_, domain, ok := cutAddress(address)
	if !ok {
		return Accepted, nil
	}
	disposable, err := list.IsDisposable(ctx, domain)
	if err != nil {
		return Accepted, fmt.Errorf("look up the disposable-domain list: %w", err)
	}
	if disposable {
		return Disposable, nil
	}
	return Accepted, nil
}

// ReasonCheckFailed is the audit reason of an address the settings could not
// be read for.
const ReasonCheckFailed = "email_rejection_check_failed"

// Refusal is the answer to an address of the verdict, in the request field
// field, and the reason the audit trail records for it. An accepted address
// answers an empty reason and nil.
func Refusal(verdict Verdict, field string) (reason string, err error) {
	switch verdict {
	case Listed:
		return "email_refused", rpcerrors.NewFieldViolationErrorWithReason(
			connect.CodeInvalidArgument, errors.New("this email address is not accepted"), field, rpcerrors.FieldReasonEmailRefused)
	case Disposable:
		return "email_disposable_domain", rpcerrors.NewFieldViolationErrorWithReason(
			connect.CodeInvalidArgument, errors.New("addresses from disposable email services are not accepted"), field, rpcerrors.FieldReasonEmailDisposableDomain)
	}
	return "", nil
}

// Matches reports whether address matches one of entries, which are
// normalized as NormalizeEntries leaves them.
func Matches(entries []string, address string) bool {
	mailbox, domain, ok := cutAddress(emailaddress.Canonical(address))
	if !ok {
		return false
	}
	host := asciiDomain(domain)
	for _, entry := range entries {
		if entryMailbox, entryDomain, isAddress := cutAddress(emailaddress.Canonical(entry)); isAddress {
			if entryMailbox == mailbox && asciiDomain(entryDomain) == host {
				return true
			}
			continue
		}
		listed := asciiDomain(entry)
		if host == listed || strings.HasSuffix(host, "."+listed) {
			return true
		}
	}
	return false
}

// NormalizeEntries trims and lowercases each entry, writes a domain in its
// canonical Unicode form, drops blank lines and duplicates, and sorts what is
// left. An entry that is neither an address nor a domain is an
// *InvalidEntryError.
func NormalizeEntries(raw []string) ([]string, error) {
	entries := make([]string, 0, len(raw))
	for _, value := range raw {
		if strings.TrimSpace(value) == "" {
			continue
		}
		entry, err := normalizeEntry(value)
		if err != nil {
			return nil, err
		}
		entries = append(entries, entry)
	}
	slices.Sort(entries)
	entries = slices.Compact(entries)
	if len(entries) > MaxEntries {
		return nil, ErrTooManyEntries
	}
	return entries, nil
}

// InvalidEntryError names the entry NormalizeEntries refused.
type InvalidEntryError struct {
	Entry string
}

func (e *InvalidEntryError) Error() string {
	return fmt.Sprintf("%s: %q", ErrInvalidEntry, e.Entry)
}

func (e *InvalidEntryError) Unwrap() error {
	return ErrInvalidEntry
}

func normalizeEntry(raw string) (string, error) {
	value := strings.ToLower(strings.TrimSpace(raw))
	invalid := &InvalidEntryError{Entry: strings.TrimSpace(raw)}
	var entry string
	if local, domain, isAddress := cutAddress(value); isAddress {
		host, ok := canonicalDomain(domain)
		if !ok || !validLocal(local) {
			return "", invalid
		}
		entry = local + "@" + host
	} else {
		host, ok := canonicalDomain(value)
		if !ok {
			return "", invalid
		}
		entry = host
	}
	if len(entry) > maxEntryLength {
		return "", invalid
	}
	return entry, nil
}

// cutAddress splits an address at its last @. A quoted local part may hold an
// @ of its own, and mail.ParseAddress accepts one, so the domain is what
// follows the last: splitting at the first would leave a domain no rule
// matches and let such an address past every one of them.
func cutAddress(address string) (local, domain string, ok bool) {
	at := strings.LastIndexByte(address, '@')
	if at < 0 {
		return "", "", false
	}
	return address[:at], address[at+1:], true
}

// validLocal accepts a local part written as a dot-atom: atext characters, or
// any non-ASCII character, separated by single dots. A local part that is only
// a tag names no mailbox, so it is refused as well.
func validLocal(local string) bool {
	if local == "" || len(local) > maxLocalLength || !utf8.ValidString(local) {
		return false
	}
	if strings.HasPrefix(local, "+") {
		return false
	}
	for atom := range strings.SplitSeq(local, ".") {
		if atom == "" {
			return false
		}
		for _, r := range atom {
			if r >= utf8.RuneSelf {
				continue
			}
			if !isAtext(byte(r)) {
				return false
			}
		}
	}
	return true
}

func isAtext(c byte) bool {
	switch {
	case 'a' <= c && c <= 'z', 'A' <= c && c <= 'Z', '0' <= c && c <= '9':
		return true
	}
	return strings.IndexByte("!#$%&'*+-/=?^_`{|}~", c) >= 0
}

// canonicalDomain answers a domain in the Unicode form IDNA maps it to, or
// false when it is not a domain of two labels or more.
func canonicalDomain(domain string) (string, bool) {
	ascii, err := idna.Lookup.ToASCII(strings.TrimSuffix(domain, "."))
	if err != nil || !disposabledomains.IsDomain(ascii) {
		return "", false
	}
	unicode, err := idna.Lookup.ToUnicode(ascii)
	if err != nil {
		return "", false
	}
	return unicode, true
}

// asciiDomain answers the ASCII form of a domain the comparison runs on, so a
// domain typed in Unicode matches the same domain written in Punycode.
func asciiDomain(domain string) string {
	domain = strings.TrimSuffix(domain, ".")
	if ascii, err := idna.Lookup.ToASCII(domain); err == nil {
		return ascii
	}
	return domain
}
