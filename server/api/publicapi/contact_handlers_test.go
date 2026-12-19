package publicapi

import (
	"context"
	"testing"
	"time"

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
