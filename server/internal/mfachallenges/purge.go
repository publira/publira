// Package mfachallenges holds the retention side of the spent MFA challenges,
// the tenant consoles', the site's, and the platform console's alike. A row in
// user_mfa_used_challenges or platform_user_mfa_used_challenges exists to
// refuse the second exchange of a challenge token, so it stops meaning
// anything the moment that token expires — five minutes after it was issued.
// A passkey ceremony in user_webauthn_ceremonies or
// platform_user_webauthn_ceremonies is the same kind of row from the other side: a challenge kept until its finish spends it, which means
// nothing once it has expired unfinished. A signed-out session in
// user_signed_out_sessions or platform_user_signed_out_sessions is one more: it
// refuses the access token it names, which refuses itself once it expires.
//
// The one-time links a tenant's accounts are sent — email verification,
// password reset, and email change, in user_email_verification_tokens,
// user_password_reset_tokens, and user_email_change_tokens — are rows of the
// same kind: each refuses itself once it expires, a day after it was sent, and
// a spent one is past its expiry within that day. So are the platform
// console's password reset and email change links, in
// platform_user_password_reset_tokens and platform_user_email_change_tokens.
// An email change request, on either side, is the one kept longer, for as long
// as the notice that it completed is still owed, as usedChallengeTables
// explains.
package mfachallenges

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/publira/publira/server/internal/dbroles"
	"github.com/publira/publira/server/internal/outbox"
)

// DefaultChunkSize bounds one DELETE statement. Every chunk is its own
// transaction, so the value trades how long a single statement holds locks and
// how much WAL it writes against how many round trips a full purge costs.
const DefaultChunkSize = 10000

// usedChallengeTables are the tables a run drains, each with the column a row
// is keyed by, the index on expires_at that keeps a chunk from scanning it,
// and the outbox events that may still need the row.
//
// The mail telling an account that its email change completed reads both
// addresses from the change request's row, and drops itself when the row is
// gone. Its event is written when the change completes, at most a day before
// the row expires, and can stay owed far longer: pending while the tenant's
// or the platform's SMTP settings are missing, or dead until an operator
// requeues it. So a
// change request is kept while an event of noticeEvents that names it is in
// any state but done, which outbox_events_idempotency_key_key finds by the
// key [outbox.ReaderEmailChangedNoticeEmailIdempotencyKey],
// [outbox.AdminEmailChangedNoticeEmailIdempotencyKey], and
// [outbox.PlatformEmailChangedNoticeEmailIdempotencyKey] give it.
var usedChallengeTables = []struct {
	name         string
	key          string
	index        string
	noticeEvents []string
}{
	{"user_mfa_used_challenges", "jti", "idx_user_mfa_used_challenges_expires_at", nil},
	{"platform_user_mfa_used_challenges", "jti", "idx_platform_user_mfa_used_challenges_expires_at", nil},
	{"user_webauthn_ceremonies", "challenge", "idx_user_webauthn_ceremonies_expires_at", nil},
	{"platform_user_webauthn_ceremonies", "challenge", "idx_platform_user_webauthn_ceremonies_expires_at", nil},
	{"user_signed_out_sessions", "jti", "idx_user_signed_out_sessions_expires_at", nil},
	{"platform_user_signed_out_sessions", "jti", "idx_platform_user_signed_out_sessions_expires_at", nil},
	{"user_email_verification_tokens", "id", "idx_user_email_verification_tokens_expires_at", nil},
	{"user_password_reset_tokens", "id", "idx_user_password_reset_tokens_expires_at", nil},
	{"user_email_change_tokens", "id", "idx_user_email_change_tokens_expires_at", []string{
		outbox.EventTypeReaderEmailChangedNoticeEmail,
		outbox.EventTypeAdminEmailChangedNoticeEmail,
	}},
	{"platform_user_password_reset_tokens", "id", "idx_platform_user_password_reset_tokens_expires_at", nil},
	{"platform_user_email_change_tokens", "id", "idx_platform_user_email_change_tokens_expires_at", []string{
		outbox.EventTypePlatformEmailChangedNoticeEmail,
	}},
}

// Purger deletes the expired spent MFA challenges, unfinished passkey
// ceremonies, signed-out sessions, and one-time links. Its database connection must use a role that reaches every
// tenant, because one run spans every tenant: [dbroles.RequireEveryTenant]
// refuses any other.
type Purger struct {
	db *sql.DB
}

// Options describes one purge run.
type Options struct {
	// Cutoff is exclusive: rows with expires_at < Cutoff are expired. A
	// scheduled run passes the current time — a spent challenge outlives its
	// token by nothing.
	Cutoff time.Time
	// ChunkSize is the row limit of a single DELETE. Zero means DefaultChunkSize.
	ChunkSize int
	// DryRun counts the expired rows and deletes nothing.
	DryRun bool
}

// Result describes what one purge run did.
type Result struct {
	// RowCount is the number of rows deleted, or — in a dry run — the number
	// of rows that would have been deleted.
	RowCount int64
	// ChunkCount is how many DELETE statements ran. Outside a dry run it is
	// at least one per table, because a run always probes each for expired
	// rows.
	ChunkCount int
	// DryRun repeats Options.DryRun so callers can log a single struct.
	DryRun bool
}

func New(db *sql.DB) *Purger {
	return &Purger{db: db}
}

// Run deletes every row whose expires_at is before opts.Cutoff, but an email
// change request whose notice is still owed, in chunks of opts.ChunkSize. Each chunk commits on its own: a cancelled or timed-out run
// keeps the chunks it already finished, and the next run resumes from there.
func (p *Purger) Run(ctx context.Context, opts Options) (Result, error) {
	if p == nil || p.db == nil {
		return Result{}, errors.New("mfa challenge purge requires a database")
	}
	if opts.Cutoff.IsZero() {
		return Result{}, errors.New("mfa challenge purge requires a cutoff")
	}
	chunkSize := opts.ChunkSize
	if chunkSize <= 0 {
		chunkSize = DefaultChunkSize
	}
	if err := dbroles.RequireEveryTenant(ctx, p.db, "mfa challenge purge"); err != nil {
		return Result{}, err
	}

	result := Result{DryRun: opts.DryRun}
	for _, table := range usedChallengeTables {
		if opts.DryRun {
			candidates, err := p.countExpired(ctx, table.name, table.key, table.noticeEvents, opts.Cutoff)
			if err != nil {
				return Result{}, fmt.Errorf("count expired challenges in %s: %w", table.name, err)
			}
			result.RowCount += candidates
			continue
		}
		if err := p.drain(ctx, table.name, table.key, table.noticeEvents, opts.Cutoff, chunkSize, &result); err != nil {
			return result, err
		}
	}
	return result, nil
}

// drain deletes the expired rows of one table, adding what it did to result.
func (p *Purger) drain(ctx context.Context, table, key string, noticeEvents []string, cutoff time.Time, chunkSize int, result *Result) error {
	for {
		deleted, err := p.deleteChunk(ctx, table, key, noticeEvents, cutoff, chunkSize)
		if err != nil {
			return fmt.Errorf("delete expired challenges from %s: %w", table, err)
		}
		result.RowCount += deleted
		result.ChunkCount++
		// A short chunk means the scan hit the end of the expired range, or
		// skipped rows a concurrent run had locked. Either way this table is
		// done; anything left over belongs to the next run.
		if deleted < int64(chunkSize) {
			return nil
		}
		if err := ctx.Err(); err != nil {
			return err
		}
	}
}

// countExpired and deleteChunk take the table and key names from
// usedChallengeTables alone, never from a caller, which is what makes
// formatting them into the statement safe.
func (p *Purger) countExpired(ctx context.Context, table, key string, noticeEvents []string, cutoff time.Time) (int64, error) {
	var count int64
	err := p.db.QueryRowContext(ctx, fmt.Sprintf(`
		SELECT count(*) FROM %s t WHERE t.expires_at < $1%s
	`, table, owedNoticeCondition(key, noticeEvents, 2)), append([]any{cutoff}, noticeKeyPrefixes(noticeEvents)...)...).Scan(&count)
	return count, err
}

func (p *Purger) deleteChunk(ctx context.Context, table, key string, noticeEvents []string, cutoff time.Time, chunkSize int) (int64, error) {
	args := append([]any{cutoff, chunkSize}, noticeKeyPrefixes(noticeEvents)...)
	deleted, err := p.db.ExecContext(ctx, deleteChunkSQL(table, key, noticeEvents), args...)
	if err != nil {
		return 0, err
	}
	return deleted.RowsAffected()
}

// deleteChunkSQL removes at most $2 rows of table whose token expired before
// $1, passing over a row a notice of noticeEvents still needs. The ordered
// subquery is what keeps a chunk bounded: the table's index on expires_at
// hands back the oldest rows without scanning the table. SKIP LOCKED then
// keeps two overlapping runs from serializing on the same rows — whatever one
// run skips, the next one picks up.
func deleteChunkSQL(table, key string, noticeEvents []string) string {
	return fmt.Sprintf(`
WITH expired AS (
	SELECT t.%[2]s
	FROM %[1]s t
	WHERE t.expires_at < $1%[3]s
	ORDER BY t.expires_at
	LIMIT $2
	FOR UPDATE OF t SKIP LOCKED
)
DELETE FROM %[1]s c
USING expired
WHERE c.%[2]s = expired.%[2]s
`, table, key, owedNoticeCondition(key, noticeEvents, 3))
}

// owedNoticeCondition keeps a row of alias t while an outbox event of one of
// noticeEvents names it, in any state but done: one whose idempotency key is
// the event type, a colon, and the row's key. The keys are passed as
// parameters from firstParam on, one prefix each, as noticeKeyPrefixes lists
// them; no noticeEvents adds nothing.
func owedNoticeCondition(key string, noticeEvents []string, firstParam int) string {
	if len(noticeEvents) == 0 {
		return ""
	}
	keys := make([]string, len(noticeEvents))
	for i := range noticeEvents {
		keys[i] = fmt.Sprintf("$%d || t.%s::text", firstParam+i, key)
	}
	return fmt.Sprintf(`
		AND NOT EXISTS (
			SELECT 1
			FROM outbox_events e
			WHERE e.idempotency_key IN (%s)
				AND e.status <> 'done'
		)`, strings.Join(keys, ", "))
}

func noticeKeyPrefixes(noticeEvents []string) []any {
	prefixes := make([]any, len(noticeEvents))
	for i, eventType := range noticeEvents {
		prefixes[i] = eventType + ":"
	}
	return prefixes
}
