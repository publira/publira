package rpcmiddleware

import (
	"context"
	"errors"
	"net/http"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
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

// Deadlines are how long each procedure of a namespace may run: Longer names
// the procedures that legitimately run longer, keyed by procedure path, and
// every other procedure gets Fallback.
type Deadlines struct {
	Fallback time.Duration
	Longer   map[string]time.Duration
}

// For is the deadline of procedure.
func (d Deadlines) For(procedure string) time.Duration {
	if deadline, ok := d.Longer[procedure]; ok {
		return deadline
	}
	return d.Fallback
}

// Interceptor ends every procedure by its deadline. A deadline the client
// sent that is sooner still wins.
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
// and the span records the code the caller is answered with. A context does
// not interrupt a read from the connection, so a client that stops sending
// halfway through its request is held to the deadline by Mux instead.
func (d Deadlines) Interceptor() connect.ServerInterceptor {
	return func(next connect.ServerFunc) connect.ServerFunc {
		return func(ctx context.Context, spec connect.Spec, stream connect.ServerStream) error {
			ctx, cancel := context.WithTimeoutCause(ctx, d.For(spec.Procedure), errDeadlineExceeded)
			defer cancel()
			err := next(ctx, spec, stream)
			if err != nil && errors.Is(context.Cause(ctx), errDeadlineExceeded) {
				return connect.NewError(connect.CodeDeadlineExceeded, errDeadlineExceeded.Error()).WithCause(err)
			}
			return err
		}
	}
}

// readGrace is how long after its procedure's deadline a connection stops
// being read. A read that times out also ends the request's own context, with
// no cause, once net/http's background read of an HTTP/1.1 connection meets
// it; landing after the deadline instead of on it leaves the deadline the
// first thing to end the handler, so it is still answered deadline_exceeded.
const readGrace = time.Second

// Mux is mux with a read deadline on the connection of every procedure
// connecthttp.Mount registers on it, readGrace after the procedure's own
// deadline: the httpserver leaves ReadTimeout at zero for the uploads' sake,
// so without it a client that sends its headers and then stalls partway
// through the body would hold the connection and the goroutine reading it
// for as long as it liked. The read that passes the deadline fails, and the
// procedure fails with it.
func (d Deadlines) Mux(mux connecthttp.ServeMux) connecthttp.ServeMux {
	return deadlineMux{mux: mux, deadlines: d}
}

type deadlineMux struct {
	mux       connecthttp.ServeMux
	deadlines Deadlines
}

func (m deadlineMux) Handle(pattern string, handler http.Handler) {
	// Mount registers each procedure under its own path, and each service
	// under a catch-all for the methods it does not know; the latter answers
	// without reading a body worth bounding, and gets the fallback.
	deadline := m.deadlines.For(pattern)
	m.mux.Handle(pattern, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// A writer that cannot take a deadline is one only a test hands in;
		// the server's own connections all can.
		_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(deadline + readGrace))
		handler.ServeHTTP(w, r)
	}))
}
