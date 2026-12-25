package outbox

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"sync"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// EventTypeTest exists so the queue, retries, and restart recovery can be
// tested without a business handler.
const EventTypeTest = "outbox_test"

// Handler runs the side effect for one claimed outbox event. It must be
// safe to call more than once for the same idempotency_key: River and the
// outbox retries are at-least-once.
type Handler func(ctx context.Context, event dbmodels.OutboxEvent) error

// Permanent wraps err so the worker marks the event dead instead of
// retrying. Use it for poison payloads, not for transient dependency
// failures.
func Permanent(err error) error {
	if err == nil {
		return nil
	}
	return &permanentError{err: err}
}

// Blocked wraps err so the worker hands the event back after
// [Config.BlockedWait] without charging an attempt. It is for a failure that
// no retry clears and no payload is at fault for: something outside the
// outbox, such as a tenant's settings, has to change first, and the event is
// owed for whenever it does. An event waits on it for as long as that takes,
// so a failure the next attempt might clear is an ordinary error instead.
func Blocked(err error) error {
	if err == nil {
		return nil
	}
	return &blockedError{err: err}
}

// IsBlocked reports whether err (or a value it unwraps to) was produced by
// [Blocked].
func IsBlocked(err error) bool {
	var target *blockedError
	return errors.As(err, &target)
}

type blockedError struct {
	err error
}

func (e *blockedError) Error() string { return e.err.Error() }

func (e *blockedError) Unwrap() error { return e.err }

// Unrecognized wraps err so the worker leaves the event for a worker of a newer
// release, as it leaves an event of a type it has no handler for: it hands the
// event back after [Config.UnknownTypeWait] without charging an attempt, and
// marks it dead once the event has waited out the window that type waits. It is
// for a value this handler does not know in the payload or in the row the event
// refers to, such as an announcement's delivery or its audience's version, which
// only a newer release writes while the two run side by side.
func Unrecognized(err error) error {
	if err == nil {
		return nil
	}
	return &unrecognizedError{err: err}
}

// IsUnrecognized reports whether err (or a value it unwraps to) was produced by
// [Unrecognized].
func IsUnrecognized(err error) bool {
	var target *unrecognizedError
	return errors.As(err, &target)
}

type unrecognizedError struct {
	err error
}

func (e *unrecognizedError) Error() string { return e.err.Error() }

func (e *unrecognizedError) Unwrap() error { return e.err }

// Undeliverable wraps err so the worker marks the event done without retrying
// it, and logs a warning instead of the failure a dead event is. It is for a
// mail whose recipient cannot receive it: an address the SMTP server refused
// for good, or one that is not an address at all. That is an everyday bounce,
// and nothing an operator does on the install would ever deliver it, so it
// neither spends the retry budget nor joins the dead events operators are told
// to watch and requeue.
func Undeliverable(err error) error {
	if err == nil {
		return nil
	}
	return &undeliverableError{err: err}
}

// IsUndeliverable reports whether err (or a value it unwraps to) was produced
// by [Undeliverable].
func IsUndeliverable(err error) bool {
	var target *undeliverableError
	return errors.As(err, &target)
}

type undeliverableError struct {
	err error
}

func (e *undeliverableError) Error() string { return e.err.Error() }

func (e *undeliverableError) Unwrap() error { return e.err }

// eventTenant answers the tenant event belongs to, and a [Permanent] error when
// its payload names another one or none. outbox_events_tenant_payload_check
// already holds the two together, so a disagreement is a row written around the
// producer, which no retry mends.
func eventTenant(event dbmodels.OutboxEvent, payloadTenantID string) (uuid.UUID, error) {
	tenantID, err := uuid.Parse(strings.TrimSpace(payloadTenantID))
	if err != nil || !event.TenantID.Valid || tenantID != event.TenantID.UUID {
		return uuid.Nil, Permanent(fmt.Errorf("%s payload does not name the tenant of its event", event.EventType))
	}
	return tenantID, nil
}

// logDroppedEvent records an event its handler completes without doing what it
// was queued for, because what the event is about was deleted, or no longer
// wants it, before the worker reached it: a reader who deleted their account,
// a contact message that was purged, a link that was used or ran out. That is
// ordinary operation rather than a failure someone has to look into, so the
// handler returns nil and the event is done, not dead; this warning is the one
// record of what it did not do. subjectID is the row the reason is about.
//
// A nil logger keeps direct handler tests and embedders that do not own a
// worker compatible; the outbox worker always supplies its configured logger.
func logDroppedEvent(ctx context.Context, logger *slog.Logger, event dbmodels.OutboxEvent, subjectID, reason string) {
	if logger == nil {
		return
	}
	attrs := []any{
		"event_id", event.ID,
		"event_type", event.EventType,
	}
	if event.TenantID.Valid {
		attrs = append(attrs, "tenant_id", event.TenantID.UUID)
	}
	attrs = append(attrs, "subject_id", subjectID, "reason", reason)
	logger.WarnContext(ctx, "dropped outbox event", attrs...)
}

// ErrResume is returned by a handler that has recorded its progress
// (RecordOutboxEventProgress) and has work left: the worker hands the event back
// as due without charging an attempt. Return it only after the cursor has moved,
// since nothing bounds how many times an event resumes.
var ErrResume = errors.New("outbox event has more work")

// IsPermanent reports whether err (or a value it unwraps to) was produced
// by [Permanent].
func IsPermanent(err error) bool {
	var target *permanentError
	return errors.As(err, &target)
}

type permanentError struct {
	err error
}

func (e *permanentError) Error() string {
	if e == nil || e.err == nil {
		return "permanent outbox error"
	}
	return e.err.Error()
}

func (e *permanentError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.err
}

// Registry maps event_type to a Handler. Lookups are safe for concurrent
// use after the worker has started; Register is meant for process setup.
type Registry struct {
	mu       sync.RWMutex
	handlers map[string]Handler
	// messages are the event types registered through RegisterMessage.
	messages map[string]bool
	// attempts are the retry budgets of the event types registered through
	// RegisterWithAttempts.
	attempts map[string]int
}

func NewRegistry() *Registry {
	return &Registry{handlers: make(map[string]Handler), messages: make(map[string]bool)}
}

// DefaultRegistry registers the test event used by the worker's own
// tests.
func DefaultRegistry() *Registry {
	r := NewRegistry()
	r.Register(EventTypeTest, HandleTestEvent)
	return r
}

// Register installs handler for eventType, which the worker runs whatever
// state the event's tenant is in. A later call with the same type replaces the
// previous handler.
//
// That is the registration for work that keeps the tenant's own state and the
// outside world's in step — dropping a cache entry, updating the search index,
// settling a store purchase — for mail the platform operator sends while
// managing the tenant, and for a request a form recorded, which opens an
// account or issues a token before it queues its mail as an event of its own.
// Dropping such a request would lose a sign-up the API had already accepted;
// running it leaves only the mail it queues to be dropped.
//
// So is the fan-out that files a published episode or a delivered
// announcement in its readers' inboxes. The tenant's schedule goes on while it
// is suspended, so its episodes are published and its announcements delivered
// on time all the same, and the inbox is where a reader finds them once the
// tenant is resumed; dropping the fan-out would leave them published or
// delivered with nobody told, and nothing tells anybody later. The fan-out
// queues the push and the mail as events of their own, and those are what a
// suspended tenant drops.
//
// Any other handler that writes to the tenant's readers or staff is registered
// with [Registry.RegisterMessage] instead.
func (r *Registry) Register(eventType string, handler Handler) {
	r.register(eventType, handler, false)
}

// RegisterMessage installs handler for eventType, an event that sends mail or
// a push notification to a tenant's readers or staff. The worker marks such an
// event done without running it while its tenant is suspended: everything it
// links to is refused until the tenant is resumed, and holding it until then
// would deliver news that is no longer new and links whose tokens have
// expired. The inbox rows of a published episode or a delivered announcement
// are not such a message, though the push and the mail that mirror them are:
// [Registry.Register] says why.
func (r *Registry) RegisterMessage(eventType string, handler Handler) {
	r.register(eventType, handler, true)
}

func (r *Registry) register(eventType string, handler Handler, message bool) {
	if r == nil || eventType == "" || handler == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.handlers == nil {
		r.handlers = make(map[string]Handler)
	}
	if r.messages == nil {
		r.messages = make(map[string]bool)
	}
	r.handlers[eventType] = handler
	r.messages[eventType] = message
}

// RegisterWithAttempts installs handler for eventType as [Registry.Register]
// does, with a retry budget of its own in place of [Config.MaxAttempts]: the
// attempt that reaches maxAttempts marks the event dead. It is for work whose
// failures last longer than the default budget spans, such as a request to a
// server a tenant runs.
func (r *Registry) RegisterWithAttempts(eventType string, handler Handler, maxAttempts int) {
	r.register(eventType, handler, false)
	if r == nil || eventType == "" || handler == nil || maxAttempts <= 0 {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.attempts == nil {
		r.attempts = make(map[string]int)
	}
	r.attempts[eventType] = maxAttempts
}

// MaxAttempts answers the retry budget of eventType: its own, or fallback for
// one registered without one.
func (r *Registry) MaxAttempts(eventType string, fallback int) int {
	if r == nil {
		return fallback
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	if n, ok := r.attempts[eventType]; ok {
		return n
	}
	return fallback
}

// attemptBudgets answers the retry budget of every event type registered with
// one of its own, keyed by type. It is never nil, so it encodes as a JSON
// object.
func (r *Registry) attemptBudgets() map[string]int {
	if r == nil {
		return map[string]int{}
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	budgets := make(map[string]int, len(r.attempts))
	maps.Copy(budgets, r.attempts)
	return budgets
}

func (r *Registry) Lookup(eventType string) (Handler, bool) {
	if r == nil {
		return nil, false
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	h, ok := r.handlers[eventType]
	return h, ok
}

// EventTypes returns every event type with a handler, sorted.
func (r *Registry) EventTypes() []string {
	if r == nil {
		return nil
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	return slices.Sorted(maps.Keys(r.handlers))
}

// IsMessage reports whether eventType was registered with
// [Registry.RegisterMessage].
func (r *Registry) IsMessage(eventType string) bool {
	if r == nil {
		return false
	}
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.messages[eventType]
}

// TestPayload is the JSON body of [EventTypeTest]. Tenant events still
// need tenant_id for the table check; the other fields drive the test
// handler.
type TestPayload struct {
	TenantID         string `json:"tenant_id,omitempty"`
	Fail             bool   `json:"fail,omitempty"`
	FailUntilAttempt int    `json:"fail_until_attempt,omitempty"`
}

// HandleTestEvent succeeds unless the payload asks it not to. Fail is a
// hard failure on every attempt. FailUntilAttempt fails while
// event.Attempts is below that value (the count of previous failures).
func HandleTestEvent(_ context.Context, event dbmodels.OutboxEvent) error {
	var payload TestPayload
	if len(event.Payload) > 0 {
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			return Permanent(fmt.Errorf("decode outbox_test payload: %w", err))
		}
	}
	if payload.Fail {
		return errors.New("outbox_test forced failure")
	}
	if payload.FailUntilAttempt > 0 && int(event.Attempts) < payload.FailUntilAttempt {
		return fmt.Errorf("outbox_test failing until attempt %d (at %d)", payload.FailUntilAttempt, event.Attempts)
	}
	return nil
}
