package rpcmiddleware

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect/v2"
)

// DefaultDeadline is how long a procedure of any namespace may run unless it
// is given a deadline of its own. It is longer than the slowest call an
// ordinary RPC makes to a service the install names — a test mail's 10 s dial
// and 30 s conversation, a search engine's 30 s connect, the 30 s a tenant
// lock waits — so that call answers its own timeout first, with the reason
// that names it.
const DefaultDeadline = time.Minute

// errDeadlineExceeded is what a caller is told when its procedure outran the
// deadline: the handler's own error says how its work broke off, which is the
// deadline's doing and not something the caller can act on.
var errDeadlineExceeded = errors.New("the request did not finish within its deadline")

// NewDeadlineInterceptor ends every procedure of a namespace by its deadline:
// longer names the procedures that legitimately run longer, keyed by procedure
// path, and every other procedure gets fallback. A deadline the client sent
// that is sooner still wins.
//
// The handler's context carries the deadline, so the query or the call it is
// waiting on stops when it passes, and the handler answers with whatever error
// that gave it — internal, as often as not. A handler that fails once the
// deadline has passed is therefore answered deadline_exceeded instead, which
// is what happened. One that finishes regardless is answered as it finished,
// since what it did is done.
//
// It goes right after the tracing interceptors, ahead of anything that reads
// the request or takes a connection, so those count against the deadline too
// and the span records the code the caller is answered with.
func NewDeadlineInterceptor(fallback time.Duration, longer map[string]time.Duration) connect.ServerInterceptor {
	return func(next connect.ServerFunc) connect.ServerFunc {
		return func(ctx context.Context, spec connect.Spec, stream connect.ServerStream) error {
			deadline := fallback
			if d, ok := longer[spec.Procedure]; ok {
				deadline = d
			}
			ctx, cancel := context.WithTimeoutCause(ctx, deadline, errDeadlineExceeded)
			defer cancel()
			err := next(ctx, spec, stream)
			if err != nil && errors.Is(context.Cause(ctx), errDeadlineExceeded) {
				return connect.NewError(connect.CodeDeadlineExceeded, errDeadlineExceeded.Error()).WithCause(err)
			}
			return err
		}
	}
}
