// Package secretreseal moves every secret the database holds onto the primary
// encryption key. A value moves when it is saved again, and some never
// are: a member of staff's authenticator secret, the refresh token of a Sign in
// with Apple link, the Web Push key pair. Until every one of them has moved,
// the key that sealed it cannot be taken out of the configuration, which is
// what rotating a key after a leak is for. A value stored without being sealed
// is sealed on the way, so that every stored secret can be said to be.
package secretreseal

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/secretcrypto"
)

// DefaultBatchSize bounds the rows one transaction locks. A batch holds its
// rows only for as long as it takes to open and seal their values, so a
// sign-in that reads one of them waits that long at most.
const DefaultBatchSize = 500

// Sealer opens a value with whichever configured key sealed it, for the
// binding it is given or, for a v1 envelope, for none, and seals one with the
// primary key for a binding. [*secretcrypto.Manager] is one.
type Sealer interface {
	DecryptString(b secretcrypto.Binding, value string) (string, error)
	DecryptUnbound(value string) (string, error)
	EncryptString(b secretcrypto.Binding, plaintext string) (string, error)
	EncryptedWithPrimary(value string) bool
}

// Column is a column that holds sealed values, with the single-column primary
// key a row of it is updated by.
type Column struct {
	Table string
	Name  string
	// Type is the column's type as format_type spells it: text, or jsonb for a
	// document whose sealed string values are sealed one by one.
	Type    string
	Key     string
	KeyType string
}

func (c Column) String() string {
	return c.Table + "." + c.Name
}

func (c Column) isDocument() bool {
	return c.Type == "jsonb"
}

// binding says what the values of a column are sealed for.
type binding struct {
	// tenant is the column naming the tenant a row belongs to, and empty for a
	// table the platform holds.
	tenant string
	// purpose is what the value of a text column is sealed for, and for a
	// document of provider fields what each field's purpose derives from.
	purpose secretcrypto.Purpose
	// provider is the column naming the provider whose fields a document
	// holds, one sealed value to a top-level member.
	provider string
	// events is, for outbox payloads, the purpose of each top-level member
	// that holds a sealed value, by event type.
	events map[string]map[string]secretcrypto.Purpose
}

// bindings is what every column that holds sealed values is sealed for, by
// table and column. A column holding a copy of another's values is bound to
// the purpose of the column it copies.
var bindings = map[string]binding{
	"platform_mail_event_config.credentials_encrypted":                {purpose: secretcrypto.PurposePlatformMailEventCredentials, provider: "provider"},
	"platform_search_config.password_encrypted":                       {purpose: secretcrypto.PurposePlatformSearchPassword},
	"platform_search_config.serving_password_encrypted":               {purpose: secretcrypto.PurposePlatformSearchPassword},
	"platform_sign_in_config.google_client_secret_encrypted":          {purpose: secretcrypto.PurposePlatformGoogleClientSecret},
	"platform_sign_in_config.microsoft_client_secret_encrypted":       {purpose: secretcrypto.PurposePlatformMicrosoftClientSecret},
	"platform_smtp_config.password_encrypted":                         {purpose: secretcrypto.PurposePlatformSMTPPassword},
	"platform_storage_config.secret_access_key_encrypted":             {purpose: secretcrypto.PurposePlatformStorageSecretKey},
	"platform_storage_config.service_account_key_encrypted":           {purpose: secretcrypto.PurposePlatformStorageServiceAccountKey},
	"platform_user_mfa_totp.secret_encrypted":                         {purpose: secretcrypto.PurposePlatformOperatorTOTP},
	"platform_webpush_config.vapid_private_key_encrypted":             {purpose: secretcrypto.PurposePlatformWebPushPrivateKey},
	"tenant_console_sign_in_config.google_client_secret_encrypted":    {tenant: "tenant_id", purpose: secretcrypto.PurposeConsoleGoogleClientSecret},
	"tenant_console_sign_in_config.microsoft_client_secret_encrypted": {tenant: "tenant_id", purpose: secretcrypto.PurposeConsoleMicrosoftClientSecret},
	"tenant_app_store_config.private_key_encrypted":                   {tenant: "tenant_id", purpose: secretcrypto.PurposeAppStorePrivateKey},
	"tenant_apple_sign_in_config.private_key_encrypted":               {tenant: "tenant_id", purpose: secretcrypto.PurposeAppleSignInPrivateKey},
	"tenant_fcm_config.service_account_json_encrypted":                {tenant: "tenant_id", purpose: secretcrypto.PurposeFCMServiceAccount},
	"tenant_google_play_config.service_account_key_encrypted":         {tenant: "tenant_id", purpose: secretcrypto.PurposeGooglePlayServiceAccountKey},
	"tenant_inbound_email_config.credentials_encrypted":               {tenant: "tenant_id", purpose: secretcrypto.PurposeInboundEmailCredentials, provider: "provider"},
	"tenant_mail_event_config.credentials_encrypted":                  {tenant: "tenant_id", purpose: secretcrypto.PurposeTenantMailEventCredentials, provider: "provider"},
	"tenant_microsoft_sign_in_config.client_secret_encrypted":         {tenant: "tenant_id", purpose: secretcrypto.PurposeMicrosoftSignInClientSecret},
	"tenant_payment_providers.credentials_encrypted":                  {tenant: "tenant_id", purpose: secretcrypto.PurposePaymentCredentials, provider: "provider"},
	"tenant_smtp_config.password_encrypted":                           {tenant: "tenant_id", purpose: secretcrypto.PurposeTenantSMTPPassword},
	"tenant_webhook_endpoints.secret_encrypted":                       {tenant: "tenant_id", purpose: secretcrypto.PurposeWebhookSecret},
	"user_identities.refresh_token_encrypted":                         {tenant: "tenant_id", purpose: secretcrypto.PurposeAppleRefreshToken},
	"user_mfa_totp.secret_encrypted":                                  {tenant: "tenant_id", purpose: secretcrypto.PurposeTOTP},
	"outbox_events.payload": {tenant: "tenant_id", events: map[string]map[string]secretcrypto.Purpose{
		outbox.EventTypeAppleSignInCodeExchange: {"code_encrypted": secretcrypto.PurposeAppleSignInCode},
		outbox.EventTypeAppleSignInTokenRevoke:  {"refresh_token_encrypted": secretcrypto.PurposeAppleRefreshToken},
	}},
}

// sealedRow is a row of a column that holds sealed values, with what the
// values are bound to.
type sealedRow struct {
	key string
	// tenant is the tenant the row belongs to, and uuid.Nil for a row the
	// platform holds.
	tenant uuid.UUID
	// kind is the provider of a document of provider fields, and the event
	// type of an outbox payload.
	kind  string
	value string
}

// bindingOf is what the value at path in row is sealed for, and false for a
// value b names no purpose for. path is empty for the value of a text column
// and the JSON path of a string in a document.
func (b binding) bindingOf(row sealedRow, path string) (secretcrypto.Binding, bool) {
	member, topLevel := strings.CutPrefix(path, "$.")
	topLevel = topLevel && !strings.ContainsAny(member, ".[")
	switch {
	case b.events != nil:
		purpose, ok := b.events[row.kind][member]
		if !topLevel || !ok {
			return secretcrypto.Binding{}, false
		}
		return secretcrypto.Binding{Tenant: row.tenant, Purpose: purpose}, true
	case b.provider != "":
		if !topLevel || row.kind == "" {
			return secretcrypto.Binding{}, false
		}
		return secretcrypto.Binding{Tenant: row.tenant, Purpose: b.purpose.Field(row.kind, member)}, true
	case path == "":
		return secretcrypto.Binding{Tenant: row.tenant, Purpose: b.purpose}, true
	default:
		return secretcrypto.Binding{}, false
	}
}

// sealedSuffix ends the name of a column, or of a member of a document, that
// holds sealed values.
const sealedSuffix = "_encrypted"

// sealsEveryString reports whether every string in a document of the column
// is sealed, as it is in a column named for holding sealed values. The other
// documents, outbox payloads, also carry strings a reader or a tenant wrote,
// which may start like an envelope without being one, so only a member named
// for holding a sealed value is opened there.
func (c Column) sealsEveryString() bool {
	return strings.HasSuffix(c.Name, sealedSuffix)
}

// Counts is what a run did with the values one key sealed.
type Counts struct {
	// Resealed is the values sealed with this key that a run sealed again with
	// the primary key in a v2 envelope, or that a dry run would have: under the
	// primary key, the v1 envelopes it had sealed.
	Resealed int
	// Current is the values sealed with the primary key in a v2 envelope
	// already, which a run opens to prove it can and otherwise leaves alone.
	Current int
	// Unreadable is the values no configured key opens, whose binding is not
	// known, or that are v1 envelopes once db records that it holds none,
	// which a run leaves as they are.
	Unreadable int
}

// Report is what a run found, by the ID of the key each value names. A value
// that names no key ID at all is counted under "".
type Report struct {
	Keys map[string]Counts
	// Plaintext is the values stored in no envelope: Resealed the ones a run
	// sealed, or a dry run would have, and Unreadable the ones it left as they
	// are, because their binding is not known or because db records that it
	// holds none.
	Plaintext Counts
	// superseded is the v1 envelopes and the plaintext values a pass sealed,
	// or a dry run would have.
	superseded int
}

// addResealed adds what a later pass sealed again and left unreadable to r.
// The values it found on the primary key already are the ones r counts
// under Resealed or Current, so they are not counted twice.
func (r *Report) addResealed(pass Report) {
	for keyID, c := range pass.Keys {
		if c.Resealed == 0 && c.Unreadable == 0 {
			continue
		}
		r.add(keyID, func(total *Counts) {
			total.Resealed += c.Resealed
			total.Unreadable += c.Unreadable
		})
	}
	r.Plaintext.Resealed += pass.Plaintext.Resealed
	r.Plaintext.Unreadable += pass.Plaintext.Unreadable
}

// Unreadable is the number of values a run left as they are.
func (r Report) Unreadable() int {
	n := r.Plaintext.Unreadable
	for _, c := range r.Keys {
		n += c.Unreadable
	}
	return n
}

func (r *Report) add(keyID string, add func(*Counts)) {
	if r.Keys == nil {
		r.Keys = map[string]Counts{}
	}
	c := r.Keys[keyID]
	add(&c)
	r.Keys[keyID] = c
}

// Options are the settings of one run.
type Options struct {
	// DryRun opens every value and counts what a run would seal again, and
	// writes nothing.
	DryRun bool
	// BatchSize is the number of rows one transaction reads, DefaultBatchSize
	// when zero.
	BatchSize int
	Logger    *slog.Logger
}

// sealedColumnsQuery finds every column a sealed value is stored in: by
// convention one whose name ends in _encrypted, and the payload of an outbox
// event, which carries a sealed value to the worker, in a member named the same
// way, when the row it came from is gone by the time the event is sent. The convention, rather than a list,
// is what keeps a column added later from being missed the day it lands:
// [SealedColumns] refuses one [bindings] does not say the binding of.
const sealedColumnsQuery = `
SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
       coalesce(k.attname, ''), coalesce(format_type(k.atttypid, k.atttypmod), '')
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p') AND NOT c.relispartition
JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
LEFT JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary AND i.indnkeyatts = 1
LEFT JOIN pg_attribute k ON k.attrelid = c.oid AND k.attnum = i.indkey[0]
WHERE a.attnum > 0
  AND NOT a.attisdropped
  AND (a.attname LIKE '%\_encrypted' OR (c.relname = 'outbox_events' AND a.attname = 'payload'))
ORDER BY c.relname, a.attname`

// SealedColumns lists every column a sealed value is stored in. A column that
// is neither text nor jsonb, whose table has no single-column primary key, or
// whose binding is not known, is refused rather than skipped: a run that left
// it out would report a database as rotated while it still held values sealed
// with the old key.
func SealedColumns(ctx context.Context, db *sql.DB) ([]Column, error) {
	rows, err := db.QueryContext(ctx, sealedColumnsQuery)
	if err != nil {
		return nil, fmt.Errorf("list the columns that hold sealed values: %w", err)
	}
	defer rows.Close() //nolint:errcheck
	var columns []Column
	for rows.Next() {
		var c Column
		if err := rows.Scan(&c.Table, &c.Name, &c.Type, &c.Key, &c.KeyType); err != nil {
			return nil, fmt.Errorf("list the columns that hold sealed values: %w", err)
		}
		if c.Type != "text" && c.Type != "jsonb" {
			return nil, fmt.Errorf("%s is %s, and only a text or jsonb column can hold a sealed value", c, c.Type)
		}
		if c.Key == "" {
			return nil, fmt.Errorf("%s has no single-column primary key to update a row of it by", c.Table)
		}
		if _, ok := bindings[c.String()]; !ok {
			return nil, fmt.Errorf("%s holds sealed values, and what they are sealed for is not known", c)
		}
		columns = append(columns, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list the columns that hold sealed values: %w", err)
	}
	return columns, nil
}

// RefusesUnbound reports whether db records that every value it stores is
// sealed in a v2 envelope, after which [Run] leaves a v1 envelope as it is.
// The processes of v0.9.2 read the same record before they open one. Every app
// role may read the record, and none may write it.
func RefusesUnbound(ctx context.Context, db *sql.DB) (bool, error) {
	return dbmodels.New(db).RefusesUnboundSecrets(ctx)
}

// RefusesPlaintext reports whether db records that every value it stores is
// sealed, after which [Run] leaves one that is not as it is. The processes of
// v0.10 read the same record before they open one. It is a record of its own
// beside [RefusesUnbound]'s, which a run of an earlier release wrote without
// looking for such a value.
func RefusesPlaintext(ctx context.Context, db *sql.DB) (bool, error) {
	return dbmodels.New(db).RefusesPlaintextSecrets(ctx)
}

// Run opens every sealed value in every column [SealedColumns] lists and seals
// the ones a key other than the primary sealed again with the primary key, in
// place and with the same plaintext. A value stored in no envelope is logged,
// counted, and sealed the same way. A value no configured key opens is logged,
// counted, and left as it is. It runs beside the serving processes:
// each batch locks the rows it rewrites until it commits, so a save that
// arrives meanwhile waits for it rather than being overwritten by it.
//
// A run that writes and leaves no value unreadable records that db holds no v1
// envelope and no value in no envelope, as [RefusesUnbound] and
// [RefusesPlaintext] read: the processes of this release and later store
// neither, so one that turns up afterwards was written in from somewhere else.
// A run after that counts one as unreadable rather than sealing it for the row
// it was written into.
//
// A value copied while a pass runs, as an unlink copies a link's Apple refresh
// token into the outbox event that revokes it, can land in a column the pass
// has already read. Every such copy is of a value the run had yet to seal, so
// the run passes over every column again until a pass meets none, and records
// the refusals only then.
func Run(ctx context.Context, db *sql.DB, sealer Sealer, opts Options) (Report, error) {
	if opts.BatchSize <= 0 {
		opts.BatchSize = DefaultBatchSize
	}
	if opts.Logger == nil {
		opts.Logger = slog.Default()
	}
	columns, err := SealedColumns(ctx, db)
	if err != nil {
		return Report{}, err
	}
	refused, err := RefusesUnbound(ctx, db)
	if err != nil {
		return Report{}, fmt.Errorf("read whether v1 envelopes are refused: %w", err)
	}
	refusedPlaintext, err := RefusesPlaintext(ctx, db)
	if err != nil {
		return Report{}, fmt.Errorf("read whether values that are not sealed are refused: %w", err)
	}
	sealer = refusing{Sealer: sealer, unbound: refused, plaintext: refusedPlaintext}
	report, err := resealColumns(ctx, db, sealer, opts, columns)
	if err != nil || opts.DryRun {
		return report, err
	}
	for last, passes := report, 1; last.superseded > 0; passes++ {
		if last.Unreadable() > 0 {
			return report, nil
		}
		if passes == maxPasses {
			return report, fmt.Errorf("each of %d passes sealed a value copied while it ran, so it is not recorded that every value is sealed; run db reseal again", passes)
		}
		if last, err = resealColumns(ctx, db, sealer, opts, columns); err != nil {
			return report, err
		}
		report.addResealed(last)
	}
	if report.Unreadable() > 0 {
		return report, nil
	}
	if err := dbmodels.New(db).RecordEverySecretSealed(ctx); err != nil {
		return report, fmt.Errorf("record that every stored value is sealed and bound: %w", err)
	}
	return report, nil
}

// maxPasses bounds the passes a run makes to meet no v1 envelope and no
// plaintext. The first seals every stored one, and the second the copies taken from them
// while the first ran; a third meets one only if a copy was taken before the
// first sealed its source and committed after the second read its column.
const maxPasses = 3

// resealColumns makes one pass over columns.
func resealColumns(ctx context.Context, db *sql.DB, sealer Sealer, opts Options, columns []Column) (Report, error) {
	var report Report
	for _, c := range columns {
		if err := resealColumn(ctx, db, sealer, opts, c, &report); err != nil {
			return report, fmt.Errorf("%s: %w", c, err)
		}
	}
	return report, nil
}

// errUnboundWrittenIn and errPlaintextWrittenIn are a v1 envelope and a value in
// no envelope found once db records that it holds none. Sealing one would bind
// it to the row it was written into.
var (
	errUnboundWrittenIn   = errors.New("a v1 envelope written in after every stored value was bound; enter the value again where it is saved")
	errPlaintextWrittenIn = errors.New("a value that is not sealed, written in after every stored value was sealed; enter it again where it is saved")
)

// refusing is a [Sealer] that opens no value of a kind db records that it
// holds none of. Until then it returns a value in no envelope as it is, which
// the Sealer it wraps refuses, for the run to seal.
type refusing struct {
	Sealer
	unbound   bool
	plaintext bool
}

func (s refusing) DecryptString(b secretcrypto.Binding, value string) (string, error) {
	if !secretcrypto.IsEncryptedEnvelope(value) {
		if s.plaintext {
			return "", errPlaintextWrittenIn
		}
		return value, nil
	}
	return s.Sealer.DecryptString(b, value)
}

func (s refusing) DecryptUnbound(value string) (string, error) {
	if s.unbound {
		return "", errUnboundWrittenIn
	}
	return s.Sealer.DecryptUnbound(value)
}

func resealColumn(ctx context.Context, db *sql.DB, sealer Sealer, opts Options, c Column, report *Report) error {
	b := bindings[c.String()]
	table := pgx.Identifier{c.Table}.Sanitize()
	column := pgx.Identifier{c.Name}.Sanitize()
	key := pgx.Identifier{c.Key}.Sanitize()
	tenant := "NULL::uuid"
	if b.tenant != "" {
		tenant = pgx.Identifier{b.tenant}.Sanitize()
	}
	kind := "''"
	switch {
	case b.provider != "":
		kind = pgx.Identifier{b.provider}.Sanitize()
	case b.events != nil:
		kind = "event_type"
	}
	// Every row of a column named for holding sealed values may hold one that
	// was never sealed, so what such a row holds does not narrow the walk. An
	// outbox payload holds one only under a member named the same way.
	holds := column + " IS NOT NULL"
	if !c.sealsEveryString() {
		holds = column + `::text LIKE '%\` + sealedSuffix + `":%'`
	}
	// Rows are walked in key order, a batch at a time. A dry run takes no lock.
	selectBatch := fmt.Sprintf(
		`SELECT %[3]s::text AS row_key, %[5]s AS row_tenant, coalesce(%[6]s::text, '') AS row_kind, %[2]s::text AS row_value FROM %[1]s
		 WHERE ($1::text IS NULL OR %[3]s > $1::text::%[4]s) AND %[7]s
		 ORDER BY %[3]s LIMIT $2`,
		table, column, key, c.KeyType, tenant, kind, holds)
	if !opts.DryRun {
		selectBatch += " FOR UPDATE"
	}
	update := fmt.Sprintf(`UPDATE %[1]s SET %[2]s = $1::text::%[4]s WHERE %[3]s = $2::text::%[5]s`,
		table, column, key, c.Type, c.KeyType)

	var after sql.NullString
	for {
		n, last, err := resealBatch(ctx, db, opts, selectBatch, update, after, func(r sealedRow) (string, bool, error) {
			return resealValue(sealer, opts.Logger, report, c, b, r)
		})
		if err != nil {
			return err
		}
		if n < opts.BatchSize {
			return nil
		}
		after = sql.NullString{String: last, Valid: true}
	}
}

// resealBatch reads one batch after the key after in a transaction of its own,
// rewrites the rows reseal changes, and returns how many rows it read and the
// key of the last.
func resealBatch(
	ctx context.Context,
	db *sql.DB,
	opts Options,
	selectBatch, update string,
	after sql.NullString,
	reseal func(sealedRow) (string, bool, error),
) (int, string, error) {
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: opts.DryRun})
	if err != nil {
		return 0, "", err
	}
	defer tx.Rollback() //nolint:errcheck

	rows, err := tx.QueryContext(ctx, selectBatch, after, opts.BatchSize)
	if err != nil {
		return 0, "", err
	}
	var batch []sealedRow
	for rows.Next() {
		var r sealedRow
		var tenant uuid.NullUUID
		if err := rows.Scan(&r.key, &tenant, &r.kind, &r.value); err != nil {
			_ = rows.Close()
			return 0, "", err
		}
		r.tenant = tenant.UUID
		batch = append(batch, r)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return 0, "", err
	}

	for _, r := range batch {
		resealed, changed, err := reseal(r)
		if err != nil {
			return 0, "", err
		}
		if !changed || opts.DryRun {
			continue
		}
		if _, err := tx.ExecContext(ctx, update, resealed, r.key); err != nil {
			return 0, "", err
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, "", err
	}
	if len(batch) == 0 {
		return 0, "", nil
	}
	return len(batch), batch[len(batch)-1].key, nil
}

// resealValue is value with every secret in it sealed with the primary key,
// and whether that changed anything. A text column holds one secret; a jsonb
// column holds one per sealed string value, as [Column.sealsEveryString] tells
// them apart. b says what each secret in r is sealed for.
func resealValue(sealer Sealer, logger *slog.Logger, report *Report, c Column, b binding, r sealedRow) (string, bool, error) {
	rowKey, value := r.key, r.value
	reseal := func(path, stored string) (string, error) {
		return resealSecret(sealer, logger, report, c, b, r, path, stored)
	}
	if !c.isDocument() {
		resealed, err := reseal("", value)
		if err != nil {
			return "", false, err
		}
		return resealed, resealed != value, nil
	}

	decoder := json.NewDecoder(strings.NewReader(value))
	decoder.UseNumber()
	var doc any
	if err := decoder.Decode(&doc); err != nil {
		return "", false, fmt.Errorf("decode the document of row %s: %w", rowKey, err)
	}
	doc, changed, err := resealDocument(doc, "$", c.sealsEveryString(), reseal)
	if err != nil {
		return "", false, err
	}
	if !changed {
		return value, false, nil
	}
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(doc); err != nil {
		return "", false, fmt.Errorf("encode the document of row %s: %w", rowKey, err)
	}
	return strings.TrimSuffix(out.String(), "\n"), true, nil
}

// resealDocument walks a decoded JSON document and passes every string that is
// to be sealed, with its JSON path, to reseal. sealed says that node is, as the
// whole document of a column named for holding sealed values is, and whatever a
// member named that way holds.
func resealDocument(node any, path string, sealed bool, reseal func(path, stored string) (string, error)) (any, bool, error) {
	switch v := node.(type) {
	case string:
		if !sealed {
			return v, false, nil
		}
		resealed, err := reseal(path, v)
		return resealed, resealed != v, err
	case map[string]any:
		changed := false
		for k, child := range v {
			next, c, err := resealDocument(child, path+"."+k, sealed || strings.HasSuffix(k, sealedSuffix), reseal)
			if err != nil {
				return nil, false, err
			}
			v[k] = next
			changed = changed || c
		}
		return v, changed, nil
	case []any:
		changed := false
		for i, child := range v {
			next, c, err := resealDocument(child, fmt.Sprintf("%s[%d]", path, i), sealed, reseal)
			if err != nil {
				return nil, false, err
			}
			v[i] = next
			changed = changed || c
		}
		return v, changed, nil
	default:
		return v, false, nil
	}
}

// resealSecret opens stored, the value at path in r, and returns it sealed with
// the primary key for the same binding, or as it is when the primary key sealed
// it already, when it does not open, or when what it is sealed for is not
// known. A blank value holds no secret, and is left as it is without being
// counted.
func resealSecret(sealer Sealer, logger *slog.Logger, report *Report, c Column, b binding, r sealedRow, path, stored string) (string, error) {
	trimmed := strings.TrimSpace(stored)
	if trimmed == "" {
		return stored, nil
	}
	rowKey := r.key
	attrs := []any{"column", c.String(), c.Key, rowKey}
	if path != "" {
		attrs = append(attrs, "path", path)
	}
	enveloped := strings.HasPrefix(trimmed, secretcrypto.EnvelopePrefix)
	count := func(add func(*Counts)) { add(&report.Plaintext) }
	if enveloped {
		keyID, _ := secretcrypto.EnvelopeKeyID(stored)
		attrs = append(attrs, "key_id", keyID)
		count = func(add func(*Counts)) { report.add(keyID, add) }
	}
	if enveloped && !secretcrypto.IsEncryptedEnvelope(stored) {
		// Sealing it as plaintext would bury a later release's envelope in one
		// that opens to it rather than to the secret.
		count(func(c *Counts) { c.Unreadable++ })
		logger.Warn("left a value in an envelope this release does not know as it is", attrs...)
		return stored, nil
	}
	bound, ok := b.bindingOf(r, path)
	if !ok {
		count(func(c *Counts) { c.Unreadable++ })
		logger.Warn("left a value whose binding is not known as it is", attrs...)
		return stored, nil
	}
	unbound := strings.HasPrefix(stored, secretcrypto.EnvelopeV1Prefix)
	var plaintext string
	var err error
	if unbound {
		plaintext, err = sealer.DecryptUnbound(stored)
	} else {
		plaintext, err = sealer.DecryptString(bound, stored)
	}
	if err != nil {
		count(func(c *Counts) { c.Unreadable++ })
		logger.Warn("left a value that does not open as it is", append(attrs, "error", err)...)
		return stored, nil
	}
	if sealer.EncryptedWithPrimary(stored) {
		count(func(c *Counts) { c.Current++ })
		return stored, nil
	}
	resealed, err := sealer.EncryptString(bound, plaintext)
	if err != nil {
		return "", fmt.Errorf("seal the value of row %s with the primary key: %w", rowKey, err)
	}
	count(func(c *Counts) { c.Resealed++ })
	if !enveloped {
		logger.Warn("found a value that is not sealed", attrs...)
	}
	if !enveloped || unbound {
		report.superseded++
	}
	return resealed, nil
}
