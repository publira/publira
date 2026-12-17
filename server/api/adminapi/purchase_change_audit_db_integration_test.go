package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/paymentprovider"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// purchaseChangeAuditFixture is the purchase fixture over a recorder that
// drops everything, with its tenant's days in UTC and two purchases paid
// through Stripe: one to refund whole and one to refund in part.
type purchaseChangeAuditFixture struct {
	*purchaseFixture
	whole  uuid.UUID
	inPart uuid.UUID
}

func newPurchaseChangeAuditFixture(t *testing.T) *purchaseChangeAuditFixture {
	t.Helper()

	f := newPurchaseFixtureWith(t, func(provider paymentprovider.Provider) paymentprovider.Provider { return provider }, func(server *adminServer) {
		server.recorder = discardRecorder{}
		server.requestScopedRecorder = false
	})
	if _, err := f.env.PG.DB.ExecContext(context.Background(), "UPDATE tenants SET timezone = 'UTC' WHERE id = $1", f.admin.Tenant.ID); err != nil {
		t.Fatalf("set the tenant's time zone: %v", err)
	}
	purchasedAt := time.Now().Add(-time.Hour)
	return &purchaseChangeAuditFixture{
		purchaseFixture: f,
		whole:           f.seedPurchase(t, purchaseSeed{reader: f.alice, episode: f.episodeA, purchasedAt: purchasedAt, paymentID: "pi_whole"}),
		inPart:          f.seedPurchase(t, purchaseSeed{reader: f.bob, episode: f.episodeB, purchasedAt: purchasedAt, paymentID: "pi_in_part"}),
	}
}

// purchaseChangeAuditPeriod is the period the fixture reconciles, by its
// target ID in the audit log.
const purchaseChangeAuditPeriod = "2026-03-01/2026-03-31"

// change refunds one purchase whole and the other in part and starts a
// reconciliation, answering each RPC's error by its name.
func (f *purchaseChangeAuditFixture) change() map[string]error {
	errs := map[string]error{}
	_, errs["RefundPurchase"] = f.refund(f.whole)
	_, errs["RefundPurchaseInPart"] = f.refundInPart(f.inPart, 200)
	_, errs["StartPaymentReconciliation"] = f.env.reconciliationClient().StartPaymentReconciliation(f.ctx(), &publiraadminv1.StartPaymentReconciliationRequest{
		Tenant: f.admin.tenantContext(), StartDate: "2026-03-01", EndDate: "2026-03-31",
	})
	return errs
}

// A refund the provider made and a reconciliation started land their entry
// with nothing from the recorder.
func TestDBPurchaseChangesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newPurchaseChangeAuditFixture(t)
	for name, err := range f.change() {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	f.env.wantChangeAuditEntry(t, f.admin, "purchase_refunded", f.whole.String())
	f.env.wantChangeAuditEntry(t, f.admin, "purchase_refunded", f.inPart.String())
	f.env.wantChangeAuditEntry(t, f.admin, "payment_reconciliation_started", purchaseChangeAuditPeriod)
}

// A refund or a reconciliation whose entry cannot be written changes nothing.
// Staff's request entry is written with the mark on the purchase before the
// provider is asked, so a refund that cannot write it asks the provider for
// nothing.
func TestDBPurchaseChangesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newPurchaseChangeAuditFixture(t)
	f.env.refuseAuditEntries(t)
	for name, err := range f.change() {
		wantInternalWithoutEntry(t, name, err)
	}

	if got := f.env.countRows(t, `
		SELECT count(*) FROM purchases
		WHERE id = ANY($1) AND revoked_at IS NULL AND staff_refund_requested_amount IS NULL
	`, []uuid.UUID{f.whole, f.inPart}); got != 2 {
		t.Errorf("purchases left as they were = %d, want both", got)
	}
	if refunds := f.stripe.Refunds(); len(refunds) != 0 {
		t.Errorf("refunds = %+v, want none asked of the provider", refunds)
	}
	if got := f.env.countRows(t, "SELECT count(*) FROM payment_reconciliations WHERE tenant_id = $1", f.admin.Tenant.ID); got != 0 {
		t.Errorf("reconciliations = %d, want none started", got)
	}
}

// refuseAuditEntriesOf makes every success entry of action fail from here on,
// leaving every other entry to land, and answers the function that lets them
// land again.
func (e *adminDBEnv) refuseAuditEntriesOf(t *testing.T, action string) func() {
	t.Helper()

	if _, err := e.PG.DB.ExecContext(context.Background(), `
		CREATE FUNCTION refuse_audit_log_of() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			RAISE EXCEPTION 'audit_logs refuses the entry';
		END
		$$;
		CREATE TRIGGER refuse_audit_log_of BEFORE INSERT ON audit_logs
			FOR EACH ROW WHEN (NEW.action = '`+action+`' AND NEW.outcome = 'success')
			EXECUTE FUNCTION refuse_audit_log_of();
	`); err != nil {
		t.Fatalf("refuse the entries of %s: %v", action, err)
	}
	return func() {
		t.Helper()
		if _, err := e.PG.DB.ExecContext(context.Background(), "DROP TRIGGER refuse_audit_log_of ON audit_logs"); err != nil {
			t.Fatalf("let the entries of %s land again: %v", action, err)
		}
	}
}

// A refund the provider made whose entry cannot be written answers internal
// without the follow-up that reads it back, which commits with the entry. The
// provider's refund cannot be taken back, and the retry refunds nothing twice,
// queues the follow-up, and writes the entry the first request owed.
func TestDBRefundPurchaseQueuesNoFollowUpWithoutTheEntryOfTheRefund(t *testing.T) {
	t.Parallel()

	f := newRefundFollowFixture(t)
	letLand := f.env.refuseAuditEntriesOf(t, "purchase_refunded")
	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	request := &publiraadminv1.RefundPurchaseRequest{Tenant: f.admin.tenantContext(), PurchaseId: f.purchaseID.String(), Reason: "The reader bought the episode twice."}

	if _, err := f.client().RefundPurchase(ctx, request); connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("RefundPurchase whose entry is refused: error = %v, want internal", err)
	}
	if got := f.followUps(t); got != 0 {
		t.Fatalf("follow-ups without the entry = %d, want none", got)
	}
	if got := f.env.countRows(t, "SELECT count(*) FROM audit_logs WHERE tenant_id = $1 AND action = 'purchase_refunded' AND target_id = $2", f.admin.Tenant.ID, f.purchaseID.String()); got != 0 {
		t.Fatalf("refund entries = %d, want none", got)
	}

	letLand()
	if _, err := f.client().RefundPurchase(ctx, request); err != nil {
		t.Fatalf("RefundPurchase again: %v", err)
	}
	if got := f.followUps(t); got != 1 {
		t.Fatalf("follow-ups after the retry = %d, want 1", got)
	}
	if got := f.fake.RefundedTotal(t, f.fake.Credentials(), f.paymentID); got != 500 {
		t.Fatalf("refunded total = %d, want 500", got)
	}
	if got := f.env.changeAuditEntries(t, f.admin, "purchase_refunded", f.purchaseID.String()); got != 1 {
		t.Fatalf("refund entries after the retry = %d, want the one the first request owed", got)
	}

	// A request that finds the refund written down already does not write it
	// again.
	if _, err := f.client().RefundPurchase(ctx, request); err != nil {
		t.Fatalf("RefundPurchase a third time: %v", err)
	}
	if got := f.env.changeAuditEntries(t, f.admin, "purchase_refunded", f.purchaseID.String()); got != 1 {
		t.Fatalf("refund entries after a third request = %d, want still 1", got)
	}
}

// Each attempt of a staff refund takes its entry once, whichever order the
// attempts finish in: a later attempt noted first leaves an earlier one owed,
// and an attempt noted already is not noted again.
func TestDBRecordStaffRefundAttemptNotesEachAttemptOnce(t *testing.T) {
	t.Parallel()

	f := newRefundFollowFixture(t)
	queries := dbmodels.New(f.env.PG.DB)
	ctx := context.Background()
	for _, step := range []struct {
		attempt int32
		noted   bool
	}{
		{attempt: 1, noted: true},
		{attempt: 0, noted: true},
		{attempt: 1, noted: false},
		{attempt: 0, noted: false},
	} {
		_, err := queries.RecordStaffRefundAttempt(ctx, dbmodels.RecordStaffRefundAttemptParams{TenantID: f.admin.Tenant.ID, ID: f.purchaseID, Attempt: step.attempt})
		if noted := err == nil; noted != step.noted || (err != nil && !errors.Is(err, sql.ErrNoRows)) {
			t.Fatalf("RecordStaffRefundAttempt(%d): err = %v, want noted %v", step.attempt, err, step.noted)
		}
	}
}
