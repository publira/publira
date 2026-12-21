package outbox_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretcrypto/secretcryptotest"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/signin/signintest"
	"github.com/publira/publira/server/internal/testutil"
)

const appleClientID = "com.example.reader.web"

type appleSignInFixture struct {
	pg        *testutil.PostgresEnv
	encryptor *secretcrypto.Manager
	tenantID  uuid.UUID
	tokens    *signintest.AppleTokens
}

func newAppleSignInFixture(t *testing.T) *appleSignInFixture {
	t.Helper()
	pg := testutil.StartIsolatedPostgres(t)
	encryptor, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{4}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	f := &appleSignInFixture{pg: pg, encryptor: encryptor, tokens: &signintest.AppleTokens{RefreshToken: "granted-token"}}
	f.tenantID = f.seedAppleTenant(t, "APPLESIGN001", "apple-sign-in.example.com")
	return f
}

// seedAppleTenant seeds a tenant with an Apple key of its own.
func (f *appleSignInFixture) seedAppleTenant(t *testing.T, code, domain string) uuid.UUID {
	t.Helper()
	tenant := f.pg.SeedTenant(t, code, domain, "Apple Sign In")
	if _, _, err := signin.NewSettings(dbmodels.New(f.pg.DB), f.encryptor).Update(context.Background(), tenant.ID, signin.UpdateInput{
		Apple: signin.AppleUpdate{
			Enabled:              true,
			ServicesID:           appleClientID,
			TeamID:               "TEAM123456",
			KeyID:                "KEY1234567",
			PrivateKey:           signintest.PrivateKeyPEM(t),
			PrivateKeyUpdateMode: secretupdate.Replace,
		},
	}); err != nil {
		t.Fatalf("save apple sign-in settings: %v", err)
	}
	return tenant.ID
}

// removeAppleKey takes the tenant's Apple settings away.
func (f *appleSignInFixture) removeAppleKey(t *testing.T) {
	t.Helper()
	if _, err := f.pg.DB.ExecContext(context.Background(), `DELETE FROM tenant_apple_sign_in_config WHERE tenant_id = $1`, f.tenantID); err != nil {
		t.Fatalf("remove the apple sign-in settings: %v", err)
	}
}

// breakAppleKey replaces the tenant's stored key with one sealed under an
// encryption key the handler does not hold.
func (f *appleSignInFixture) breakAppleKey(t *testing.T) {
	t.Helper()
	other, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{5}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	sealed, err := signin.Seal(other, secretcrypto.ForTenant(f.tenantID, secretcrypto.PurposeAppleSignInPrivateKey), signintest.PrivateKeyPEM(t))
	if err != nil {
		t.Fatalf("seal the key: %v", err)
	}
	if _, err := f.pg.DB.ExecContext(context.Background(), `UPDATE tenant_apple_sign_in_config SET private_key_encrypted = $2 WHERE tenant_id = $1`, f.tenantID, sealed); err != nil {
		t.Fatalf("replace the apple sign-in key: %v", err)
	}
}

func (f *appleSignInFixture) seal(t *testing.T, purpose secretcrypto.Purpose, plaintext string) string {
	t.Helper()
	sealed, err := signin.Seal(f.encryptor, secretcrypto.ForTenant(f.tenantID, purpose), plaintext)
	if err != nil {
		t.Fatalf("seal: %v", err)
	}
	return sealed
}

func (f *appleSignInFixture) handlerConfig(t *testing.T) outbox.AppleSignInHandlerConfig {
	return outbox.AppleSignInHandlerConfig{DB: f.pg.OpenOutboxDB(t), Encryptor: f.encryptor, Tokens: f.tokens}
}

func (f *appleSignInFixture) event(t *testing.T, eventType string, payload any) dbmodels.OutboxEvent {
	t.Helper()
	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("encode payload: %v", err)
	}
	return dbmodels.OutboxEvent{
		ID:        uuid.Must(uuid.NewV7()),
		TenantID:  uuid.NullUUID{UUID: f.tenantID, Valid: true},
		EventType: eventType,
		Payload:   body,
	}
}

// A link that went while its code was exchanged leaves nothing to keep the
// token on, so the token the exchange granted is revoked there and then, and
// the log says the event was dropped rather than that the exchange succeeded.
func TestAppleCodeExchangeRevokesWhatItGotForALinkThatIsGone(t *testing.T) {
	t.Parallel()
	f := newAppleSignInFixture(t)
	sealed, err := signin.Seal(f.encryptor, secretcrypto.ForTenant(f.tenantID, secretcrypto.PurposeAppleSignInCode), "apple-code")
	if err != nil {
		t.Fatalf("seal the code: %v", err)
	}
	identityID := uuid.NewString()
	event := f.event(t, outbox.EventTypeAppleSignInCodeExchange, outbox.AppleSignInCodeExchangePayload{
		TenantID:      f.tenantID.String(),
		IdentityID:    identityID,
		ClientID:      appleClientID,
		CodeEncrypted: sealed,
	})
	logger, logs := newDropLogger(t)
	cfg := f.handlerConfig(t)
	cfg.Logger = logger

	if err := outbox.NewAppleSignInCodeExchangeHandler(cfg)(context.Background(), event); err != nil {
		t.Fatalf("handle: %v", err)
	}
	assertDropLog(t, logs, event, identityID, "link_not_found_or_keeps_a_token")
	if got := f.tokens.Exchanges(); len(got) != 1 || got[0].Code != "apple-code" {
		t.Fatalf("exchanges = %+v", got)
	}
	if got := f.tokens.Revocations(); len(got) != 1 || got[0].RefreshToken != "granted-token" || got[0].ClientID != appleClientID {
		t.Fatalf("revocations = %+v, want the token the exchange granted", got)
	}
}

// A code Apple refuses, or a client secret it refuses, cannot be exchanged by
// trying again: the code expires long before the tenant could fix its key.
func TestAppleCodeExchangeGivesUpOnARefusal(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name    string
		refusal error
	}{
		{name: "refused code", refusal: signin.ErrInvalidGrant},
		{name: "refused client secret", refusal: signin.ErrInvalidClient},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newAppleSignInFixture(t)
			f.tokens.ExchangeErr = tc.refusal
			event := f.event(t, outbox.EventTypeAppleSignInCodeExchange, outbox.AppleSignInCodeExchangePayload{
				TenantID:      f.tenantID.String(),
				IdentityID:    uuid.NewString(),
				ClientID:      appleClientID,
				CodeEncrypted: f.seal(t, secretcrypto.PurposeAppleSignInCode, "expired-code"),
			})

			err := outbox.NewAppleSignInCodeExchangeHandler(f.handlerConfig(t))(context.Background(), event)
			if !outbox.IsPermanent(err) || !errors.Is(err, tc.refusal) {
				t.Fatalf("handle error = %v, want a permanent %v", err, tc.refusal)
			}
			if got := f.tokens.Revocations(); len(got) != 0 {
				t.Fatalf("revocations = %+v, want none without a token", got)
			}
		})
	}
}

// A payload naming another tenant than its event would exchange or revoke
// with that tenant's key, so it is refused before any call to Apple, even
// when the tenant it names has a key to use.
func TestAppleSignInHandlersRefuseAPayloadNamingAnotherTenant(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name    string
		handler func(outbox.AppleSignInHandlerConfig) outbox.Handler
		event   func(f *appleSignInFixture, t *testing.T, payloadTenant string) dbmodels.OutboxEvent
	}{
		{
			name:    "code exchange",
			handler: outbox.NewAppleSignInCodeExchangeHandler,
			event: func(f *appleSignInFixture, t *testing.T, payloadTenant string) dbmodels.OutboxEvent {
				return f.event(t, outbox.EventTypeAppleSignInCodeExchange, outbox.AppleSignInCodeExchangePayload{
					TenantID:      payloadTenant,
					IdentityID:    uuid.NewString(),
					ClientID:      appleClientID,
					CodeEncrypted: f.seal(t, secretcrypto.PurposeAppleSignInCode, "apple-code"),
				})
			},
		},
		{
			name:    "token revocation",
			handler: outbox.NewAppleSignInTokenRevokeHandler,
			event: func(f *appleSignInFixture, t *testing.T, payloadTenant string) dbmodels.OutboxEvent {
				return f.event(t, outbox.EventTypeAppleSignInTokenRevoke, outbox.AppleSignInTokenRevokePayload{
					TenantID:              payloadTenant,
					ClientID:              appleClientID,
					RefreshTokenEncrypted: f.seal(t, secretcrypto.PurposeAppleRefreshToken, "owed-token"),
				})
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newAppleSignInFixture(t)
			otherTenantID := f.seedAppleTenant(t, "APPLESIGN002", "other-apple-sign-in.example.com")

			err := tc.handler(f.handlerConfig(t))(context.Background(), tc.event(f, t, otherTenantID.String()))
			if !outbox.IsPermanent(err) {
				t.Fatalf("handle error = %v, want a permanent failure", err)
			}
			if got := f.tokens.Exchanges(); len(got) != 0 {
				t.Fatalf("exchanges = %+v, want none", got)
			}
			if got := f.tokens.Revocations(); len(got) != 0 {
				t.Fatalf("revocations = %+v, want none", got)
			}
		})
	}
}

// The code expires within minutes, so a tenant without a key the handler can
// use is not waited for.
func TestAppleCodeExchangeGivesUpWithoutAUsableKey(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		damage func(f *appleSignInFixture, t *testing.T)
		want   error
	}{
		{name: "no stored key", damage: (*appleSignInFixture).removeAppleKey, want: signin.ErrAppleNotConfigured},
		{name: "key that does not decrypt", damage: (*appleSignInFixture).breakAppleKey, want: signin.ErrDecryptFailed},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newAppleSignInFixture(t)
			tc.damage(f, t)
			event := f.event(t, outbox.EventTypeAppleSignInCodeExchange, outbox.AppleSignInCodeExchangePayload{
				TenantID:      f.tenantID.String(),
				IdentityID:    uuid.NewString(),
				ClientID:      appleClientID,
				CodeEncrypted: f.seal(t, secretcrypto.PurposeAppleSignInCode, "apple-code"),
			})

			err := outbox.NewAppleSignInCodeExchangeHandler(f.handlerConfig(t))(context.Background(), event)
			if !outbox.IsPermanent(err) || !errors.Is(err, tc.want) {
				t.Fatalf("handle error = %v, want a permanent %v", err, tc.want)
			}
			if got := f.tokens.Exchanges(); len(got) != 0 {
				t.Fatalf("exchanges = %+v, want none", got)
			}
		})
	}
}

// A token the exchange granted but the link cannot keep, and that Apple then
// fails to revoke, is given up rather than retried: the retry would exchange
// the spent code again, which Apple refuses, and still hold no token to revoke.
func TestAppleCodeExchangeGivesUpWhenTheUnkeptTokenIsNotRevoked(t *testing.T) {
	t.Parallel()
	f := newAppleSignInFixture(t)
	revokeErr := errors.New("apple's token endpoint did not answer")
	f.tokens.RevokeErr = revokeErr
	event := f.event(t, outbox.EventTypeAppleSignInCodeExchange, outbox.AppleSignInCodeExchangePayload{
		TenantID:      f.tenantID.String(),
		IdentityID:    uuid.NewString(),
		ClientID:      appleClientID,
		CodeEncrypted: f.seal(t, secretcrypto.PurposeAppleSignInCode, "apple-code"),
	})

	err := outbox.NewAppleSignInCodeExchangeHandler(f.handlerConfig(t))(context.Background(), event)
	if !outbox.IsPermanent(err) || !errors.Is(err, revokeErr) {
		t.Fatalf("handle error = %v, want a permanent failure carrying the revocation's", err)
	}
	if got := f.tokens.Exchanges(); len(got) != 1 {
		t.Fatalf("exchanges = %+v, want one", got)
	}
	if got := f.tokens.Revocations(); len(got) != 1 || got[0].RefreshToken != "granted-token" {
		t.Fatalf("revocations = %+v, want the token the exchange granted", got)
	}
}

// A token Apple no longer knows is already in the state the revocation asks
// for.
func TestAppleTokenRevocationIsDoneForATokenAppleNoLongerKnows(t *testing.T) {
	t.Parallel()
	f := newAppleSignInFixture(t)
	f.tokens.RevokeErr = signin.ErrInvalidGrant
	sealed, err := signin.Seal(f.encryptor, secretcrypto.ForTenant(f.tenantID, secretcrypto.PurposeAppleRefreshToken), "stale-token")
	if err != nil {
		t.Fatalf("seal the token: %v", err)
	}
	event := f.event(t, outbox.EventTypeAppleSignInTokenRevoke, outbox.AppleSignInTokenRevokePayload{
		TenantID:              f.tenantID.String(),
		ClientID:              appleClientID,
		RefreshTokenEncrypted: sealed,
	})

	if err := outbox.NewAppleSignInTokenRevokeHandler(f.handlerConfig(t))(context.Background(), event); err != nil {
		t.Fatalf("handle: %v", err)
	}
	if got := f.tokens.Revocations(); len(got) != 1 || got[0].RefreshToken != "stale-token" {
		t.Fatalf("revocations = %+v", got)
	}
}

// A tenant without a key the handler can use is waited for without spending
// the revocation's budget, since the revocation is owed to the reader and a
// restored key can still pay it.
func TestAppleTokenRevocationWaitsForAUsableKey(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		damage func(f *appleSignInFixture, t *testing.T)
		want   error
	}{
		{name: "no stored key", damage: (*appleSignInFixture).removeAppleKey, want: signin.ErrAppleNotConfigured},
		{name: "key that does not decrypt", damage: (*appleSignInFixture).breakAppleKey, want: signin.ErrDecryptFailed},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newAppleSignInFixture(t)
			tc.damage(f, t)
			event := f.event(t, outbox.EventTypeAppleSignInTokenRevoke, outbox.AppleSignInTokenRevokePayload{
				TenantID:              f.tenantID.String(),
				ClientID:              appleClientID,
				RefreshTokenEncrypted: f.seal(t, secretcrypto.PurposeAppleRefreshToken, "owed-token"),
			})

			err := outbox.NewAppleSignInTokenRevokeHandler(f.handlerConfig(t))(context.Background(), event)
			if !outbox.IsBlocked(err) || outbox.IsPermanent(err) || !errors.Is(err, tc.want) {
				t.Fatalf("handle error = %v, want a blocked %v", err, tc.want)
			}
			if got := f.tokens.Revocations(); len(got) != 0 {
				t.Fatalf("revocations = %+v, want none", got)
			}
		})
	}
}

// The code is spent once Apple answers, so a token the link could not keep is
// revoked rather than left for a retry that cannot get it back.
func TestAppleCodeExchangeRevokesATokenItCouldNotStore(t *testing.T) {
	t.Parallel()
	f := newAppleSignInFixture(t)
	ctx := context.Background()
	reader := f.pg.SeedEndUser(t, f.tenantID, "APPLEREADER1", "reader@apple-sign-in.example.com", "Reader")
	identityID := uuid.Must(uuid.NewV7())
	if _, err := f.pg.DB.ExecContext(ctx, `INSERT INTO user_identities (id, tenant_id, user_id, provider, subject, email_at_link)
		VALUES ($1, $2, $3, 'apple', 'apple-subject', $4)`, identityID, f.tenantID, reader.ID, reader.Email); err != nil {
		t.Fatalf("seed the link: %v", err)
	}
	// Stands in for a database that fails the write after Apple has answered.
	if _, err := f.pg.DB.ExecContext(ctx, `
		CREATE FUNCTION refuse_identity_update() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN RAISE EXCEPTION 'the write failed'; END $$;
		CREATE TRIGGER refuse_identity_update BEFORE UPDATE ON user_identities
			FOR EACH ROW EXECUTE FUNCTION refuse_identity_update();`); err != nil {
		t.Fatalf("make the write fail: %v", err)
	}
	t.Cleanup(func() {
		if _, err := f.pg.DB.ExecContext(context.Background(), `
			DROP TRIGGER refuse_identity_update ON user_identities;
			DROP FUNCTION refuse_identity_update();`); err != nil {
			t.Errorf("drop the failing write: %v", err)
		}
	})
	sealed, err := signin.Seal(f.encryptor, secretcrypto.ForTenant(f.tenantID, secretcrypto.PurposeAppleSignInCode), "apple-code")
	if err != nil {
		t.Fatalf("seal the code: %v", err)
	}
	event := f.event(t, outbox.EventTypeAppleSignInCodeExchange, outbox.AppleSignInCodeExchangePayload{
		TenantID:      f.tenantID.String(),
		IdentityID:    identityID.String(),
		ClientID:      appleClientID,
		CodeEncrypted: sealed,
	})

	err = outbox.NewAppleSignInCodeExchangeHandler(f.handlerConfig(t))(ctx, event)
	if !outbox.IsPermanent(err) {
		t.Fatalf("handle error = %v, want a permanent failure", err)
	}
	if got := f.tokens.Revocations(); len(got) != 1 || got[0].RefreshToken != "granted-token" {
		t.Fatalf("revocations = %+v, want the token that was not stored", got)
	}
}

// A database that does not answer is retried while the code is still valid,
// unlike a tenant without a usable key.
func TestAppleCodeExchangeRetriesAKeyLookupTheDatabaseFailed(t *testing.T) {
	t.Parallel()
	f := newAppleSignInFixture(t)
	db := f.pg.OpenOutboxDB(t)
	if err := db.Close(); err != nil {
		t.Fatalf("close the database: %v", err)
	}
	sealed, err := signin.Seal(f.encryptor, secretcrypto.ForTenant(f.tenantID, secretcrypto.PurposeAppleSignInCode), "apple-code")
	if err != nil {
		t.Fatalf("seal the code: %v", err)
	}
	event := f.event(t, outbox.EventTypeAppleSignInCodeExchange, outbox.AppleSignInCodeExchangePayload{
		TenantID:      f.tenantID.String(),
		IdentityID:    uuid.NewString(),
		ClientID:      appleClientID,
		CodeEncrypted: sealed,
	})

	err = outbox.NewAppleSignInCodeExchangeHandler(outbox.AppleSignInHandlerConfig{DB: db, Encryptor: f.encryptor, Tokens: f.tokens})(context.Background(), event)
	if err == nil || outbox.IsPermanent(err) {
		t.Fatalf("handle error = %v, want a failure the worker retries", err)
	}
	if got := f.tokens.Exchanges(); len(got) != 0 {
		t.Fatalf("exchanges = %+v, want none before the key is read", got)
	}
}

// A value from before every value was bound opens only once the worker has
// read that the install still allows it. A database that did not answer that
// is retried, as any other, rather than taken for a value that will never
// open.
func TestAppleSignInHandlersRetryAValueWhoseRefusalCouldNotBeRead(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name      string
		eventType string
		handler   func(outbox.AppleSignInHandlerConfig) outbox.Handler
		payload   func(f *appleSignInFixture, sealed string) any
	}{
		{
			name:      "code exchange",
			eventType: outbox.EventTypeAppleSignInCodeExchange,
			handler:   outbox.NewAppleSignInCodeExchangeHandler,
			payload: func(f *appleSignInFixture, sealed string) any {
				return outbox.AppleSignInCodeExchangePayload{
					TenantID:      f.tenantID.String(),
					IdentityID:    uuid.NewString(),
					ClientID:      appleClientID,
					CodeEncrypted: sealed,
				}
			},
		},
		{
			name:      "token revocation",
			eventType: outbox.EventTypeAppleSignInTokenRevoke,
			handler:   outbox.NewAppleSignInTokenRevokeHandler,
			payload: func(f *appleSignInFixture, sealed string) any {
				return outbox.AppleSignInTokenRevokePayload{
					TenantID:              f.tenantID.String(),
					ClientID:              appleClientID,
					RefreshTokenEncrypted: sealed,
				}
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newAppleSignInFixture(t)
			unanswered := errors.New("database did not answer")
			f.encryptor.RefuseUnboundWhen(func(context.Context) (bool, error) { return false, unanswered })
			sealed, err := secretcryptotest.V1Sealer{KeyID: "k1", Key: bytes.Repeat([]byte{4}, 32)}.EncryptString(secretcrypto.Binding{}, "owed-value")
			if err != nil {
				t.Fatalf("seal: %v", err)
			}

			err = tc.handler(f.handlerConfig(t))(context.Background(), f.event(t, tc.eventType, tc.payload(f, sealed)))
			if err == nil || outbox.IsPermanent(err) || !errors.Is(err, secretcrypto.ErrUnboundUndecided) {
				t.Fatalf("handle error = %v, want a retryable %v", err, secretcrypto.ErrUnboundUndecided)
			}
		})
	}
}
