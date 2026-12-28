package paymentreconciliation_test

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/payjp"
	"github.com/publira/publira/server/internal/paymentprovider/payjp/payjptest"
	"github.com/publira/publira/server/internal/paymentprovider/paymentprovidertest"
	"github.com/publira/publira/server/internal/paymentprovider/stripe"
	"github.com/publira/publira/server/internal/paymentprovider/stripe/stripetest"
	"github.com/publira/publira/server/internal/paymentreconciliation"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretupdate"
	"github.com/publira/publira/server/internal/testutil"
)

// stripeTenant is a tenant that takes payments through a fake of Stripe.
type stripeTenant struct {
	pg       *testutil.PostgresEnv
	tenantID uuid.UUID
	readerID uuid.UUID
	episode  uuid.UUID
	stripe   *stripetest.Fixture
	deps     paymentreconciliation.Deps
}

func newStripeTenant(t *testing.T) *stripeTenant {
	t.Helper()
	pg := testutil.StartIsolatedPostgres(t)
	ctx := context.Background()
	encryptor, err := secretcrypto.NewManager(map[string][]byte{"k1": bytes.Repeat([]byte{7}, 32)}, "k1")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	fixture := stripetest.NewFixture(t)
	registry := paymentprovider.NewRegistry(fixture.Provider())
	tenant := pg.SeedTenant(t, "RECONCILE001", "reconcile.example.com", "Reconcile")
	credentials := fixture.Credentials()
	if _, err := paymentsettings.New(dbmodels.New(pg.DB), encryptor, registry, nil, slog.Default()).UpsertProvider(ctx, tenant.ID, paymentsettings.ProviderInput{
		Provider: stripe.ID,
		Enabled:  true,
		Currency: "JPY",
		Fields: []paymentsettings.FieldUpdate{
			{Name: stripe.FieldSecretKey, Mode: secretupdate.Replace, Value: credentials[stripe.FieldSecretKey]},
			{Name: stripe.FieldWebhookSecret, Mode: secretupdate.Replace, Value: credentials[stripe.FieldWebhookSecret]},
		},
	}, paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("save payment settings: %v", err)
	}
	series := pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "RECONSER"})
	episode := pg.SeedEpisode(t, tenant.ID, series.ID, testutil.EpisodeSeed{PublicID: "RECONEP1", Price: 500})
	reader := pg.SeedEndUser(t, tenant.ID, "RECONUSR", "reader@reconcile.example.com", "Reader")
	return &stripeTenant{
		pg: pg, tenantID: tenant.ID, readerID: reader.ID, episode: episode.ID, stripe: fixture,
		deps: paymentreconciliation.Deps{
			DB:       pg.OpenContentStatsDB(t),
			Secrets:  encryptor,
			Payments: registry,
			Logger:   slog.New(slog.DiscardHandler),
		},
	}
}

// paid makes Stripe hold a payment of price taken at at.
func (s *stripeTenant) paid(t *testing.T, paymentID string, price int32, test bool, at time.Time) {
	t.Helper()
	s.stripe.PaymentTaken(t, s.stripe.Credentials(), paymentprovidertest.Checkout{
		PaymentID: paymentID,
		Purchase:  paymentprovider.Purchase{Price: price, Currency: "JPY"},
		Test:      test,
	}, at)
}

// bought records the purchase a payment's notification would have recorded.
func (s *stripeTenant) bought(t *testing.T, paymentID string, price int32, test bool, at time.Time) uuid.UUID {
	t.Helper()
	id := uuid.New()
	if _, err := s.pg.DB.ExecContext(context.Background(), `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, currency, purchased_at,
			provider, provider_checkout_id, provider_payment_id, is_test)
		VALUES ($1, $2, $3, $4, $5, 'JPY', $6, 'stripe', $7, $8, $9)
	`, id, s.tenantID, s.readerID, s.episode, price, at, "cs_"+paymentID, paymentID, test); err != nil {
		t.Fatalf("insert purchase: %v", err)
	}
	return id
}

// start writes a run of the month from first, as StartPaymentReconciliation
// does.
func (s *stripeTenant) start(t *testing.T, first time.Time) uuid.UUID {
	t.Helper()
	id := uuid.Must(uuid.NewV7())
	if _, err := s.pg.DB.ExecContext(context.Background(), `
		INSERT INTO payment_reconciliations (id, tenant_id, provider, start_date, end_date, time_zone, starts_at, ends_at)
		VALUES ($1, $2, 'stripe', $3, $4, 'UTC', $5, $6)
	`, id, s.tenantID, first, first.AddDate(0, 1, -1), first, first.AddDate(0, 1, 0)); err != nil {
		t.Fatalf("insert reconciliation: %v", err)
	}
	return id
}

type finding struct {
	kind      string
	test      bool
	paymentID string
	purchase  uuid.NullUUID
}

func (s *stripeTenant) findings(t *testing.T, runID uuid.UUID) []finding {
	t.Helper()
	rows, err := s.pg.DB.QueryContext(context.Background(), `
		SELECT kind, is_test, COALESCE(provider_payment_id, ''), purchase_id
		FROM payment_reconciliation_findings
		WHERE tenant_id = $1 AND reconciliation_id = $2
		ORDER BY occurred_at, id
	`, s.tenantID, runID)
	if err != nil {
		t.Fatalf("list findings: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var got []finding
	for rows.Next() {
		var f finding
		if err := rows.Scan(&f.kind, &f.test, &f.paymentID, &f.purchase); err != nil {
			t.Fatalf("scan finding: %v", err)
		}
		got = append(got, f)
	}
	return got
}

func (s *stripeTenant) run(t *testing.T, runID uuid.UUID) dbmodels.PaymentReconciliation {
	t.Helper()
	run, err := dbmodels.New(s.pg.DB).GetPaymentReconciliation(context.Background(), dbmodels.GetPaymentReconciliationParams{TenantID: s.tenantID, ID: runID})
	if err != nil {
		t.Fatalf("get reconciliation: %v", err)
	}
	return run
}

func TestDBReconciliationFindsThePaymentWhoseNotificationNeverArrived(t *testing.T) {
	t.Parallel()
	s := newStripeTenant(t)
	february := time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC)
	march := time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)

	// February is clean: its one payment has its purchase.
	s.paid(t, "pi_feb", 500, false, february.Add(9*24*time.Hour))
	s.bought(t, "pi_feb", 500, false, february.Add(9*24*time.Hour+time.Minute))

	// In March one notification never arrived, a test payment has its test
	// purchase, and a live purchase meets only a test payment of the same id.
	s.paid(t, "pi_mar", 500, false, march.Add(9*24*time.Hour))
	s.bought(t, "pi_mar", 500, false, march.Add(9*24*time.Hour+time.Minute))
	s.paid(t, "pi_lost", 300, false, march.Add(10*24*time.Hour))
	s.paid(t, "pi_test", 200, true, march.Add(11*24*time.Hour))
	s.bought(t, "pi_test", 200, true, march.Add(11*24*time.Hour+time.Minute))
	s.paid(t, "pi_mode", 400, true, march.Add(12*24*time.Hour))
	// A plan's invoice whose notification never arrived is no purchase's, as
	// Stripe's own records tell it.
	s.paid(t, "pi_invoice", 980, false, march.Add(13*24*time.Hour))
	s.stripe.API.SetInvoicePayment(s.stripe.Credentials()[stripe.FieldSecretKey], "in_lost", "pi_invoice")
	livePurchase := s.bought(t, "pi_mode", 400, false, march.Add(12*24*time.Hour+time.Minute))

	// A refund that arrived in February for a payment no purchase names, and
	// one that arrived in March, after the March period began.
	if _, err := s.pg.DB.ExecContext(context.Background(), `
		INSERT INTO unapplied_refunds (tenant_id, provider, provider_payment_id, refunded_amount, currency, received_at)
		VALUES ($1, 'stripe', 'pi_held', 500, 'JPY', $2), ($1, 'stripe', 'pi_recent', 500, 'JPY', $3)
	`, s.tenantID, february.Add(20*24*time.Hour), march.Add(2*24*time.Hour)); err != nil {
		t.Fatalf("hold refunds: %v", err)
	}

	februaryRun := s.start(t, february)
	marchRun := s.start(t, march)
	summary, err := paymentreconciliation.RunPending(context.Background(), s.deps)
	if err != nil {
		t.Fatalf("RunPending: %v", err)
	}
	if summary.Succeeded != 2 || summary.Failed != 0 {
		t.Fatalf("summary = %+v, want both runs to succeed", summary)
	}

	if got := s.findings(t, februaryRun); len(got) != 0 {
		t.Fatalf("February findings = %+v, want none for a clean period", got)
	}
	if run := s.run(t, februaryRun); !run.FinishedAt.Valid || run.RecordCount.Int32 != 1 || run.MatchedCount.Int32 != 1 || run.FindingCount.Int32 != 0 {
		t.Fatalf("February run = %+v, want one payment matched", run)
	}

	want := []finding{
		{kind: paymentreconciliation.KindHeldRefund, paymentID: "pi_held"},
		{kind: paymentreconciliation.KindRecordUnmatched, paymentID: "pi_lost"},
		{kind: paymentreconciliation.KindRecordUnmatched, test: true, paymentID: "pi_mode"},
		{kind: paymentreconciliation.KindPurchaseUnmatched, paymentID: "pi_mode", purchase: uuid.NullUUID{UUID: livePurchase, Valid: true}},
	}
	if got := s.findings(t, marchRun); !slices.Equal(got, want) {
		t.Fatalf("March findings = %+v, want %+v", got, want)
	}
	if run := s.run(t, marchRun); run.RecordCount.Int32 != 4 || run.PurchaseCount.Int32 != 3 || run.MatchedCount.Int32 != 2 || run.FindingCount.Int32 != 4 {
		t.Fatalf("March run = %+v, want 4 payments, 3 purchases, 2 matched, 4 findings", run)
	}

	// A second pass finds nothing waiting.
	if summary, err := paymentreconciliation.RunPending(context.Background(), s.deps); err != nil || summary != (paymentreconciliation.Summary{}) {
		t.Fatalf("second pass = %+v, %v; want nothing run", summary, err)
	}
}

func TestDBReconciliationRecordsCredentialsTheProviderRefuses(t *testing.T) {
	t.Parallel()
	s := newStripeTenant(t)
	s.stripe.API.RevokeSecretKey(s.stripe.Credentials()[stripe.FieldSecretKey])
	runID := s.start(t, time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC))

	summary, err := paymentreconciliation.RunPending(context.Background(), s.deps)
	if err != nil {
		t.Fatalf("RunPending: %v", err)
	}
	if summary.Failed != 1 {
		t.Fatalf("summary = %+v, want the run failed", summary)
	}
	run := s.run(t, runID)
	if !run.FinishedAt.Valid || run.Failure != (sql.NullString{String: paymentreconciliation.FailureCredentials, Valid: true}) || run.RecordCount.Valid {
		t.Fatalf("run = %+v, want it failed on its credentials with no counts", run)
	}
}

// A provider the tenant turned off is a failure its admin clears in the
// payment settings, so the run asks for the credentials to be checked rather
// than for the period to be reconciled again later.
func TestDBReconciliationRecordsADisabledProviderAsItsCredentials(t *testing.T) {
	t.Parallel()
	s := newStripeTenant(t)
	if _, err := s.pg.DB.ExecContext(context.Background(), `
		UPDATE tenant_payment_providers SET enabled = false WHERE tenant_id = $1 AND provider = 'stripe'
	`, s.tenantID); err != nil {
		t.Fatalf("disable Stripe: %v", err)
	}
	runID := s.start(t, time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC))

	summary, err := paymentreconciliation.RunPending(context.Background(), s.deps)
	if err != nil {
		t.Fatalf("RunPending: %v", err)
	}
	if summary != (paymentreconciliation.Summary{Failed: 1}) {
		t.Fatalf("summary = %+v, want the run failed", summary)
	}
	run := s.run(t, runID)
	if !run.FinishedAt.Valid || run.Failure != (sql.NullString{String: paymentreconciliation.FailureCredentials, Valid: true}) || run.RecordCount.Valid {
		t.Fatalf("run = %+v, want it failed on its credentials with no counts", run)
	}
}

// unreachableProvider is a provider that fails to list its payments for a
// reason other than the credentials.
type unreachableProvider struct {
	paymentprovider.Provider
}

func (unreachableProvider) ListTransactions(context.Context, paymentprovider.Credentials, time.Time, time.Time, []paymentprovider.StartedCheckout) ([]paymentprovider.Transaction, error) {
	return nil, errors.New("503 Service Unavailable")
}

func TestDBReconciliationRecordsAProviderItCannotReachAsUnavailable(t *testing.T) {
	t.Parallel()
	s := newStripeTenant(t)
	s.deps.Payments = paymentprovider.NewRegistry(unreachableProvider{s.stripe.Provider()})
	runID := s.start(t, time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC))

	summary, err := paymentreconciliation.RunPending(context.Background(), s.deps)
	if err != nil {
		t.Fatalf("RunPending: %v", err)
	}
	if summary != (paymentreconciliation.Summary{Failed: 1}) {
		t.Fatalf("summary = %+v, want the run failed", summary)
	}
	run := s.run(t, runID)
	if !run.FinishedAt.Valid || run.Failure != (sql.NullString{String: paymentreconciliation.FailureUnavailable, Valid: true}) || run.RecordCount.Valid {
		t.Fatalf("run = %+v, want it failed as unavailable with no counts", run)
	}
}

// A run whose worker died with it is taken over once its claim has gone
// stale, and one another worker may still be running is left to that worker.
func TestDBReconciliationTakesOverOnlyAStaleClaim(t *testing.T) {
	t.Parallel()
	s := newStripeTenant(t)
	// PostgreSQL keeps microseconds.
	now := time.Now().Truncate(time.Microsecond)
	s.deps.Now = func() time.Time { return now }
	claimed := func(first, claimedAt time.Time) uuid.UUID {
		t.Helper()
		id := s.start(t, first)
		if _, err := s.pg.DB.ExecContext(context.Background(), `UPDATE payment_reconciliations SET claimed_at = $2 WHERE id = $1`, id, claimedAt); err != nil {
			t.Fatalf("claim the run: %v", err)
		}
		return id
	}
	heldSince := now.Add(-paymentreconciliation.StaleClaim + time.Minute)
	stale := claimed(time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), now.Add(-paymentreconciliation.StaleClaim-time.Minute))
	held := claimed(time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC), heldSince)

	summary, err := paymentreconciliation.RunPending(context.Background(), s.deps)
	if err != nil {
		t.Fatalf("RunPending: %v", err)
	}
	if summary != (paymentreconciliation.Summary{Succeeded: 1}) {
		t.Fatalf("summary = %+v, want the stale run alone to succeed", summary)
	}
	if run := s.run(t, stale); !run.FinishedAt.Valid || run.Failure.Valid || !run.RecordCount.Valid || !run.ClaimedAt.Time.Equal(now) {
		t.Fatalf("stale run = %+v, want it completed under a claim of %s", run, now)
	}
	if run := s.run(t, held); run.FinishedAt.Valid || !run.ClaimedAt.Time.Equal(heldSince) {
		t.Fatalf("held run = %+v, want it unfinished under its claim of %s", run, heldSince)
	}
}

// A tenant holding two providers reconciles each against its own records: a
// run reads the provider it names, and matches only the purchases paid
// through it.
func TestDBReconciliationReadsEachProviderTheTenantHolds(t *testing.T) {
	t.Parallel()
	s := newStripeTenant(t)
	payjpFixture := payjptest.NewFixture(t)
	s.deps.Payments = paymentprovider.NewRegistry(s.stripe.Provider(), payjpFixture.Provider())
	credentials := payjpFixture.Credentials()
	if _, err := paymentsettings.New(dbmodels.New(s.pg.DB), s.deps.Secrets, s.deps.Payments, nil, slog.Default()).UpsertProvider(context.Background(), s.tenantID, paymentsettings.ProviderInput{
		Provider: payjp.ID,
		Enabled:  true,
		Fields: []paymentsettings.FieldUpdate{
			{Name: payjp.FieldSecretKey, Mode: secretupdate.Replace, Value: credentials[payjp.FieldSecretKey]},
			{Name: payjp.FieldWebhookToken, Mode: secretupdate.Replace, Value: credentials[payjp.FieldWebhookToken]},
		},
	}, paymentsettings.AuditMeta{}); err != nil {
		t.Fatalf("hold PAY.JP: %v", err)
	}
	march := time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)

	s.paid(t, "pi_stripe", 500, false, march.Add(9*24*time.Hour))
	s.bought(t, "pi_stripe", 500, false, march.Add(9*24*time.Hour+time.Minute))
	payjpFixture.PaymentTaken(t, credentials, paymentprovidertest.Checkout{
		PaymentID: "pfw_payjp",
		Purchase:  paymentprovider.Purchase{Price: 300, Currency: "JPY"},
	}, march.Add(10*24*time.Hour))
	if _, err := s.pg.DB.ExecContext(context.Background(), `
		INSERT INTO purchases (id, tenant_id, user_id, episode_id, price_at_purchase, currency, purchased_at,
			provider, provider_checkout_id, provider_payment_id)
		VALUES ($1, $2, $3, $4, 300, 'JPY', $5, 'payjp', 'cs_payjp', 'pfw_payjp')
	`, uuid.New(), s.tenantID, s.readerID, s.episode, march.Add(10*24*time.Hour+time.Minute)); err != nil {
		t.Fatalf("insert the PAY.JP purchase: %v", err)
	}

	stripeRun := s.start(t, march)
	payjpRun := uuid.Must(uuid.NewV7())
	if _, err := s.pg.DB.ExecContext(context.Background(), `
		INSERT INTO payment_reconciliations (id, tenant_id, provider, start_date, end_date, time_zone, starts_at, ends_at)
		VALUES ($1, $2, 'payjp', $3, $4, 'UTC', $5, $6)
	`, payjpRun, s.tenantID, march, march.AddDate(0, 1, -1), march, march.AddDate(0, 1, 0)); err != nil {
		t.Fatalf("insert the PAY.JP reconciliation: %v", err)
	}
	summary, err := paymentreconciliation.RunPending(context.Background(), s.deps)
	if err != nil {
		t.Fatalf("RunPending: %v", err)
	}
	if summary.Succeeded != 2 || summary.Failed != 0 {
		t.Fatalf("summary = %+v, want both runs to succeed", summary)
	}
	for _, runID := range []uuid.UUID{stripeRun, payjpRun} {
		if got := s.findings(t, runID); len(got) != 0 {
			t.Fatalf("findings of %s = %+v, want none", runID, got)
		}
		if run := s.run(t, runID); run.RecordCount.Int32 != 1 || run.PurchaseCount.Int32 != 1 || run.MatchedCount.Int32 != 1 {
			t.Fatalf("run %s = %+v, want its provider's one payment matched to its one purchase", run.Provider.String, run)
		}
	}
}

// The worker takes the tenants in turn: a tenant that started several runs
// has the next of them taken only after every other tenant waiting has had
// one of its own taken, however late those were started.
func TestDBReconciliationClaimsTheTenantsInTurn(t *testing.T) {
	t.Parallel()
	s := newStripeTenant(t)
	ctx := context.Background()
	other := s.pg.SeedTenant(t, "RECONCILE002", "reconcile-other.example.com", "Reconcile Other")
	base := time.Now().Add(-time.Hour)
	insert := func(tenantID uuid.UUID, month time.Month, startedAt time.Time) uuid.UUID {
		t.Helper()
		id := uuid.Must(uuid.NewV7())
		first := time.Date(2026, month, 1, 0, 0, 0, 0, time.UTC)
		if _, err := s.pg.DB.ExecContext(ctx, `
			INSERT INTO payment_reconciliations (id, tenant_id, provider, start_date, end_date, time_zone, starts_at, ends_at, started_at)
			VALUES ($1, $2, 'stripe', $3, $4, 'UTC', $5, $6, $7)
		`, id, tenantID, first, first.AddDate(0, 1, -1), first, first.AddDate(0, 1, 0), startedAt); err != nil {
			t.Fatalf("insert reconciliation: %v", err)
		}
		return id
	}
	first := insert(s.tenantID, time.January, base)
	second := insert(s.tenantID, time.February, base.Add(time.Minute))
	third := insert(s.tenantID, time.March, base.Add(2*time.Minute))
	otherFirst := insert(other.ID, time.January, base.Add(3*time.Minute))
	otherSecond := insert(other.ID, time.February, base.Add(4*time.Minute))

	queries := dbmodels.New(s.deps.DB)
	var claimed []uuid.UUID
	for i := range 6 {
		at := base.Add(10*time.Minute + time.Duration(i)*time.Second)
		run, err := queries.ClaimPaymentReconciliationAcrossTenants(ctx, dbmodels.ClaimPaymentReconciliationAcrossTenantsParams{
			ClaimedAt:   sql.NullTime{Time: at, Valid: true},
			StaleBefore: sql.NullTime{Time: at.Add(-paymentreconciliation.StaleClaim), Valid: true},
		})
		if errors.Is(err, sql.ErrNoRows) {
			break
		}
		if err != nil {
			t.Fatalf("ClaimPaymentReconciliationAcrossTenants: %v", err)
		}
		claimed = append(claimed, run.ID)
	}
	if want := []uuid.UUID{first, otherFirst, second, otherSecond, third}; !slices.Equal(claimed, want) {
		t.Fatalf("claimed = %v, want %v", claimed, want)
	}
}

// A pass deletes the runs that finished longer ago than the retention, with
// their findings, and keeps every younger one.
func TestDBReconciliationDeletesTheRunsPastTheirRetention(t *testing.T) {
	t.Parallel()
	s := newStripeTenant(t)
	ctx := context.Background()
	now := time.Now()
	s.deps.Now = func() time.Time { return now }
	expired := s.start(t, time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC))
	kept := s.start(t, time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC))
	for id, finishedAt := range map[uuid.UUID]time.Time{
		expired: now.Add(-paymentreconciliation.Retention - time.Minute),
		kept:    now.Add(-paymentreconciliation.Retention + time.Minute),
	} {
		if _, err := s.pg.DB.ExecContext(ctx, `
			UPDATE payment_reconciliations
			SET claimed_at = $2, finished_at = $2, record_count = 1, purchase_count = 0, matched_count = 0, finding_count = 1
			WHERE id = $1
		`, id, finishedAt); err != nil {
			t.Fatalf("finish the run: %v", err)
		}
		if _, err := s.pg.DB.ExecContext(ctx, `
			INSERT INTO payment_reconciliation_findings (id, tenant_id, reconciliation_id, kind, is_test, provider_payment_id, occurred_at)
			VALUES ($1, $2, $3, 'record_unmatched', false, 'pi_lost', $4)
		`, uuid.Must(uuid.NewV7()), s.tenantID, id, finishedAt); err != nil {
			t.Fatalf("insert a finding: %v", err)
		}
	}

	summary, err := paymentreconciliation.RunPending(ctx, s.deps)
	if err != nil {
		t.Fatalf("RunPending: %v", err)
	}
	if summary != (paymentreconciliation.Summary{Expired: 1}) {
		t.Fatalf("summary = %+v, want the one expired run deleted and nothing run", summary)
	}
	var runs, findings int
	if err := s.pg.DB.QueryRowContext(ctx, `
		SELECT (SELECT count(*) FROM payment_reconciliations WHERE id = $1),
			(SELECT count(*) FROM payment_reconciliation_findings WHERE reconciliation_id = $1)
	`, expired).Scan(&runs, &findings); err != nil {
		t.Fatalf("count the expired run: %v", err)
	}
	if runs != 0 || findings != 0 {
		t.Fatalf("expired run left %d rows and %d findings, want none", runs, findings)
	}
	if run := s.run(t, kept); run.ID != kept || len(s.findings(t, kept)) != 1 {
		t.Fatalf("kept run = %+v, want it and its finding kept", run)
	}
}
