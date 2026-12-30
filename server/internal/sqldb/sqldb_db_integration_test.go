package sqldb

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	semconv "go.opentelemetry.io/otel/semconv/v1.43.0"

	"github.com/publira/publira/server/internal/testutil"
)

// A query issued inside a request must show up as a child of that
// request's span. Without it a trace says a handler took 400ms but not
// that the database did.
func TestDBQueriesBecomeChildSpans(t *testing.T) {
	env := testutil.StartPostgres(t)
	recorder, provider := recordSpans(t)
	db := openDB(t, env.PublicURL)

	ctx, parent := provider.Tracer("test").Start(t.Context(), "inbound request")

	// Shaped like a generated statement so the span carries the same
	// attributes a sqlc query would produce.
	const query = `-- name: GetTenantCount :one
SELECT count(*) FROM tenants
`
	var tenants int
	if err := db.QueryRowContext(ctx, query).Scan(&tenants); err != nil {
		t.Fatalf("QueryRowContext: %v", err)
	}
	parent.End()

	spans := recorder.Ended()
	var queryChildren int
	for _, span := range spans {
		if span.SpanContext().SpanID() == parent.SpanContext().SpanID() {
			continue
		}
		if span.Parent().SpanID() != parent.SpanContext().SpanID() {
			continue
		}
		if span.SpanContext().TraceID() != parent.SpanContext().TraceID() {
			t.Errorf("span %q trace = %s, want the parent's trace %s",
				span.Name(), span.SpanContext().TraceID(), parent.SpanContext().TraceID())
		}
		if span.Name() != querySpanName {
			continue
		}
		queryChildren++
		assertQueryAttributes(t, span.Attributes())
		assertServerAttributes(t, span.Attributes(), env.PublicURL)
	}
	if queryChildren == 0 {
		t.Fatalf("no %q span was recorded as a child of the request span; recorded %d spans",
			querySpanName, len(spans))
	}
}

// A query's arguments are an email address, a token, a password hash: what a
// span exporter ships to a tracing backend must never carry them. The statement
// text with its placeholders is fine, and is asserted so that the test cannot
// pass on spans that recorded nothing at all.
func TestDBSpansNeverCarryArgumentValues(t *testing.T) {
	env := testutil.StartPostgres(t)
	recorder, _ := recordSpans(t)
	db := openDB(t, env.PublicURL)

	const marker = "secret-argument@example.com"
	const query = `-- name: GetArgumentEcho :one
SELECT $1::text
`
	var echoed string
	if err := db.QueryRowContext(t.Context(), query, marker).Scan(&echoed); err != nil {
		t.Fatalf("QueryRowContext: %v", err)
	}
	// The value has to reach the server for the assertion below to mean
	// anything.
	if echoed != marker {
		t.Fatalf("echoed %q, want %q", echoed, marker)
	}
	if _, err := db.ExecContext(t.Context(), query, marker); err != nil {
		t.Fatalf("ExecContext: %v", err)
	}

	spans := recorder.Ended()
	var statements int
	for _, span := range spans {
		if strings.Contains(span.Name(), marker) {
			t.Errorf("span name %q carries the argument", span.Name())
		}
		assertNoArgument(t, span.Name(), span.Attributes(), marker)
		for _, event := range span.Events() {
			if strings.Contains(event.Name, marker) {
				t.Errorf("span %q event %q carries the argument", span.Name(), event.Name)
			}
			assertNoArgument(t, span.Name()+" event "+event.Name, event.Attributes, marker)
		}
		if strings.Contains(span.Status().Description, marker) {
			t.Errorf("span %q status %q carries the argument", span.Name(), span.Status().Description)
		}
		if span.Name() != querySpanName {
			continue
		}
		statements++
		text := ""
		for _, kv := range span.Attributes() {
			if kv.Key == semconv.DBQueryTextKey {
				text = kv.Value.AsString()
			}
		}
		if !strings.Contains(text, "SELECT $1::text") {
			t.Errorf("%s = %q, want the statement with its placeholder", semconv.DBQueryTextKey, text)
		}
	}
	if statements < 2 {
		t.Fatalf("recorded %d %q spans, want one for the query and one for the exec; recorded %d spans",
			statements, querySpanName, len(spans))
	}
}

// The bound is what a burst of requests runs into: past it a caller waits for
// a connection to be returned instead of opening one more against the
// database's max_connections.
func TestDBOpenBoundsThePool(t *testing.T) {
	env := testutil.StartPostgres(t)
	const bound = 3
	t.Setenv(maxOpenConnsEnv, "3")
	t.Setenv(maxIdleConnsEnv, "")
	t.Setenv(connMaxIdleTimeEnv, "")
	db := openDB(t, env.PublicURL)

	if got := db.Stats().MaxOpenConnections; got != bound {
		t.Fatalf("MaxOpenConnections = %d, want %d", got, bound)
	}
	held := make([]*sql.Conn, 0, bound)
	t.Cleanup(func() {
		for _, conn := range held {
			_ = conn.Close()
		}
	})
	for range bound {
		conn, err := db.Conn(t.Context())
		if err != nil {
			t.Fatalf("db.Conn: %v", err)
		}
		held = append(held, conn)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancel()
	extra, err := db.Conn(ctx)
	if err == nil {
		_ = extra.Close()
		t.Fatalf("a connection past the bound of %d was opened", bound)
	}
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("db.Conn past the bound: %v, want it to wait until the deadline", err)
	}
	if got := db.Stats().OpenConnections; got != bound {
		t.Fatalf("OpenConnections = %d, want %d", got, bound)
	}
}

// recordSpans installs a tracer provider that keeps every ended span. The
// instrumented driver reads the global provider, the same way it does in a
// server process where tracing.Setup installed it.
func recordSpans(t *testing.T) (*tracetest.SpanRecorder, *sdktrace.TracerProvider) {
	t.Helper()

	recorder := tracetest.NewSpanRecorder()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(recorder))
	previousProvider := otel.GetTracerProvider()
	t.Cleanup(func() {
		otel.SetTracerProvider(previousProvider)
		if err := provider.Shutdown(context.Background()); err != nil {
			t.Errorf("provider.Shutdown: %v", err)
		}
	})
	otel.SetTracerProvider(provider)
	return recorder, provider
}

func openDB(t *testing.T, url string) *sql.DB {
	t.Helper()

	db, err := Open(url)
	if err != nil {
		t.Fatalf("sqldb.Open: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("db.Close: %v", err)
		}
	})
	return db
}

// assertNoArgument fails on any attribute value of where that contains marker,
// whatever its key or type, so an attribute added later is covered too.
func assertNoArgument(t *testing.T, where string, attributes []attribute.KeyValue, marker string) {
	t.Helper()

	for _, kv := range attributes {
		if strings.Contains(kv.Value.String(), marker) {
			t.Errorf("%s: %s = %q carries the argument", where, kv.Key, kv.Value.String())
		}
	}
}

// assertQueryAttributes pins what a statement span is allowed to say: the
// operation and the sqlc query name identify it at low cardinality, and the
// statement text is the generated SQL with placeholders. This statement has
// no arguments, so TestDBSpansNeverCarryArgumentValues pins that their values
// never appear.
func assertQueryAttributes(t *testing.T, attributes []attribute.KeyValue) {
	t.Helper()

	values := map[attribute.Key]string{}
	for _, kv := range attributes {
		values[kv.Key] = kv.Value.AsString()
	}

	if got := values[semconv.DBOperationNameKey]; got != "SELECT" {
		t.Errorf("%s = %q, want SELECT", semconv.DBOperationNameKey, got)
	}
	if got := values[semconv.DBQuerySummaryKey]; got != "GetTenantCount" {
		t.Errorf("%s = %q, want GetTenantCount", semconv.DBQuerySummaryKey, got)
	}
	if got := values[semconv.DBSystemNameKey]; got != "postgresql" {
		t.Errorf("%s = %q, want postgresql", semconv.DBSystemNameKey, got)
	}
	if got := values[semconv.DBQueryTextKey]; !strings.Contains(got, "SELECT count(*) FROM tenants") {
		t.Errorf("%s = %q, want the generated statement", semconv.DBQueryTextKey, got)
	}
}

// assertServerAttributes pins that a statement span names the server it was
// sent to, which is how a trace tells a replica's answer from the primary's.
func assertServerAttributes(t *testing.T, attributes []attribute.KeyValue, rawURL string) {
	t.Helper()

	u, err := url.Parse(rawURL)
	if err != nil {
		t.Fatalf("parse %q: %v", rawURL, err)
	}
	values := map[attribute.Key]attribute.Value{}
	for _, kv := range attributes {
		values[kv.Key] = kv.Value
	}
	if got := values[semconv.ServerAddressKey].AsString(); got != u.Hostname() {
		t.Errorf("%s = %q, want %q", semconv.ServerAddressKey, got, u.Hostname())
	}
	if got := strconv.FormatInt(values[semconv.ServerPortKey].AsInt64(), 10); got != u.Port() {
		t.Errorf("%s = %s, want %s", semconv.ServerPortKey, got, u.Port())
	}
}

// A statement whose context ends stops on the server too, rather than running
// on to its end in a backend nobody is waiting for: pgx sends the server a
// cancel request as it closes the connection. This is what lets an RPC's
// deadline stand in for a statement_timeout on the roles, as server/README.md
// decides, so a driver option or an upgrade that drops it fails here.
func TestDBAStatementWhoseContextEndsStopsOnTheServer(t *testing.T) {
	t.Parallel()

	env := testutil.StartIsolatedPostgres(t)
	db := openDB(t, env.PublicURL)
	db.SetMaxOpenConns(1)
	observer := openDB(t, env.URL)

	ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancel()
	if _, err := db.ExecContext(ctx, "SELECT pg_sleep(60)"); err == nil {
		t.Fatal("pg_sleep(60) finished within its 200ms context")
	}

	deadline := time.Now().Add(10 * time.Second)
	for {
		var running int
		if err := observer.QueryRowContext(t.Context(), `
			SELECT count(*) FROM pg_stat_activity
			WHERE query = 'SELECT pg_sleep(60)' AND state = 'active'
		`).Scan(&running); err != nil {
			t.Fatalf("read pg_stat_activity: %v", err)
		}
		if running == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("pg_sleep(60) is still running on the server 10s after its context ended")
		}
		time.Sleep(50 * time.Millisecond)
	}

	var one int
	if err := db.QueryRowContext(t.Context(), "SELECT 1").Scan(&one); err != nil {
		t.Fatalf("the pool's next statement: %v", err)
	}
}
