package rpcmiddleware_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect/v2"

	publiraemailv1 "github.com/publira/publira/server/internal/proto/gen/publira/email/v1"
	"github.com/publira/publira/server/internal/proto/gen/publira/email/v1/publiraemailv1connect"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

// blockUntilDone waits for the handler's context to end and fails the way a
// query cut off by it does: with an internal error that says nothing of the
// deadline.
func blockUntilDone(ctx context.Context, _ *publiraemailv1.RenderEmailRequest) (*publiraemailv1.RenderEmailResponse, error) {
	<-ctx.Done()
	return nil, connect.NewError(connect.CodeInternal, "failed to list rows").WithCause(ctx.Err())
}

// A handler that blocks past the deadline is answered deadline_exceeded, not
// with the internal error its cut-off work gave it.
func TestNewDeadlineInterceptor_AnswersABlockedHandlerDeadlineExceeded(t *testing.T) {
	t.Parallel()

	client := newRendererClient(rpcmiddleware.NewDeadlineInterceptor(50*time.Millisecond, nil), renderer{serve: blockUntilDone})

	start := time.Now()
	_, err := client.RenderEmail(t.Context(), &publiraemailv1.RenderEmailRequest{})
	if connect.CodeOf(err) != connect.CodeDeadlineExceeded {
		t.Fatalf("error = %v, want deadline_exceeded", err)
	}
	if elapsed := time.Since(start); elapsed > 5*time.Second {
		t.Fatalf("answered after %s, want soon after the 50ms deadline", elapsed)
	}
}

// A procedure given a deadline of its own runs past the namespace's.
func TestNewDeadlineInterceptor_GivesTheNamedProcedureItsOwnDeadline(t *testing.T) {
	t.Parallel()

	interceptor := rpcmiddleware.NewDeadlineInterceptor(time.Nanosecond, map[string]time.Duration{
		publiraemailv1connect.EmailRendererServiceRenderEmailProcedure: time.Minute,
	})
	client := newRendererClient(interceptor, renderer{
		serve: func(ctx context.Context, _ *publiraemailv1.RenderEmailRequest) (*publiraemailv1.RenderEmailResponse, error) {
			deadline, ok := ctx.Deadline()
			if !ok || time.Until(deadline) < 30*time.Second {
				return nil, connect.NewError(connect.CodeInternal, "the deadline was the namespace's")
			}
			return &publiraemailv1.RenderEmailResponse{Html: "rendered"}, nil
		},
	})

	res, err := client.RenderEmail(t.Context(), &publiraemailv1.RenderEmailRequest{})
	if err != nil {
		t.Fatalf("RenderEmail: %v", err)
	}
	if res.GetHtml() != "rendered" {
		t.Fatalf("html = %q, want the handler's answer", res.GetHtml())
	}
}

// A handler that finishes after the deadline has passed is answered as it
// finished: what it did is done, and an error would say otherwise.
func TestNewDeadlineInterceptor_KeepsTheAnswerOfAHandlerThatFinished(t *testing.T) {
	t.Parallel()

	client := newRendererClient(rpcmiddleware.NewDeadlineInterceptor(time.Millisecond, nil), renderer{
		serve: func(ctx context.Context, _ *publiraemailv1.RenderEmailRequest) (*publiraemailv1.RenderEmailResponse, error) {
			<-ctx.Done()
			return &publiraemailv1.RenderEmailResponse{Html: "rendered"}, nil
		},
	})

	res, err := client.RenderEmail(t.Context(), &publiraemailv1.RenderEmailRequest{})
	if err != nil {
		t.Fatalf("RenderEmail: %v", err)
	}
	if res.GetHtml() != "rendered" {
		t.Fatalf("html = %q, want the handler's answer", res.GetHtml())
	}
}

// An error a handler answers before the deadline passes is the caller's to
// see, whatever it is.
func TestNewDeadlineInterceptor_LeavesAnErrorBeforeTheDeadlineAlone(t *testing.T) {
	t.Parallel()

	client := newRendererClient(rpcmiddleware.NewDeadlineInterceptor(time.Minute, nil), renderer{
		serve: func(context.Context, *publiraemailv1.RenderEmailRequest) (*publiraemailv1.RenderEmailResponse, error) {
			return nil, connect.NewError(connect.CodeNotFound, "not found")
		},
	})

	_, err := client.RenderEmail(t.Context(), &publiraemailv1.RenderEmailRequest{})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("error = %v, want the handler's not_found", err)
	}
}
