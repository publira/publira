// Package paymentrecord records in the tenant's database what a payment
// provider reports of its checkouts and purchases: a purchase paid, a checkout
// expired, and a refund made or failed. The public API records what a
// provider's notification says through it, and the worker what
// [NewPaymentRefundFollowHandler] and [NewPaymentCheckoutFollowHandler] read
// back from a provider that may send none.
package paymentrecord

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// Recorder records on one tenant's connection. Its methods log a failure where
// it happens and answer the error the payment webhook answers for it.
type Recorder struct {
	queries dbmodels.Querier
	begin   func(context.Context) (*sql.Tx, error)
	logger  *slog.Logger
}

// New answers a [Recorder] that reads and writes through queries and opens its
// transactions with begin. Both have to be bound to the tenant's connection,
// or row-level security hides the tenant's rows from what it records.
func New(queries dbmodels.Querier, begin func(context.Context) (*sql.Tx, error), logger *slog.Logger) *Recorder {
	return &Recorder{queries: queries, begin: begin, logger: logger}
}

// internalError logs err under msg and answers a message that names no cause.
// A canceled or timed-out context is answered as it is, so that Connect maps
// it to its own code.
func (r *Recorder) internalError(ctx context.Context, msg string, err error, keyvals ...any) error {
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	args := make([]any, 0, len(keyvals)+2)
	args = append(args, keyvals...)
	args = append(args, "error", err)
	r.logger.ErrorContext(ctx, msg, args...)
	return connect.NewError(connect.CodeInternal, "internal server error")
}

// WithPaymentLock runs fn in a transaction that holds the lock on one payment
// of the provider, which every write that matches a refund or a dispute to a
// subscription payment or holds one for it takes, so the two cannot miss each
// other.
func (r *Recorder) WithPaymentLock(ctx context.Context, tenantID uuid.UUID, providerID, paymentID string, fn func(queries dbmodels.Querier) error) error {
	tx, err := r.begin(ctx)
	if err != nil {
		return r.internalError(ctx, "failed to begin the payment transaction", err, "payment_id", paymentID)
	}
	defer tx.Rollback() //nolint:errcheck
	queries := dbmodels.New(tx)
	if err := queries.LockProviderPayment(ctx, dbmodels.LockProviderPaymentParams{
		TenantID:          tenantID,
		Provider:          providerID,
		ProviderPaymentID: paymentID,
	}); err != nil {
		return r.internalError(ctx, "failed to lock a payment", err, "payment_id", paymentID)
	}
	if err := fn(queries); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return r.internalError(ctx, "failed to commit the payment transaction", err, "payment_id", paymentID)
	}
	return nil
}
