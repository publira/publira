package publicapi

import (
	"context"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	"github.com/publira/publira/server/internal/ratelimit"
)

// forgetRecorder is a limiter store that records the context each removal
// arrives with, which is what decides whether a shared store would see it.
type forgetRecorder struct {
	key string
	err error
}

func (*forgetRecorder) Incr(context.Context, string, time.Duration) (int64, error) { return 0, nil }
func (*forgetRecorder) Add(context.Context, string, time.Duration) (bool, error)   { return true, nil }
func (*forgetRecorder) Decr(context.Context, string) error                         { return nil }
func (*forgetRecorder) Get(context.Context, string) (int64, error)                 { return 0, nil }

func (r *forgetRecorder) Forget(ctx context.Context, key string) error {
	r.key = key
	r.err = ctx.Err()
	return nil
}

func TestReleaseContactClaimOutlivesTheCancelledRequest(t *testing.T) {
	t.Parallel()

	store := &forgetRecorder{}
	s := &apiServer{guards: readerGuards{limiter: ratelimit.New(store)}}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	s.releaseContactClaim(ctx, "contact.repeat:key")

	if store.key != "contact.repeat:key" {
		t.Fatalf("Forget(%q), want Forget(%q)", store.key, "contact.repeat:key")
	}
	if store.err != nil {
		t.Fatalf("Forget ran on a context that had ended: %v", store.err)
	}
}

// The public API is where a reader reads what the tenant holds about them, so
// no message in it may carry the note staff keep. The contact form answers with
// nothing today; this is what keeps a later field from carrying the note.
func TestPublicAPICarriesNoStaffNote(t *testing.T) {
	var carrying []string
	protoregistry.GlobalFiles.RangeFilesByPackage("publira.v1", func(file protoreflect.FileDescriptor) bool {
		messages := file.Messages()
		for i := range messages.Len() {
			collectStaffNoteFields(messages.Get(i), &carrying)
		}
		return true
	})
	if len(carrying) > 0 {
		t.Errorf("public API messages carry a staff note: %v", carrying)
	}
}

func collectStaffNoteFields(message protoreflect.MessageDescriptor, carrying *[]string) {
	fields := message.Fields()
	for i := range fields.Len() {
		if field := fields.Get(i); strings.Contains(string(field.Name()), "staff_note") {
			*carrying = append(*carrying, string(field.FullName()))
		}
	}
	nested := message.Messages()
	for i := range nested.Len() {
		collectStaffNoteFields(nested.Get(i), carrying)
	}
}
