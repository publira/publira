package rpcmiddleware_test

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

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
func TestDeadlinesInterceptor_AnswersABlockedHandlerDeadlineExceeded(t *testing.T) {
	t.Parallel()

	client := newRendererClient(rpcmiddleware.Deadlines{Fallback: 50 * time.Millisecond}.Interceptor(), renderer{serve: blockUntilDone})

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
func TestDeadlinesInterceptor_GivesTheNamedProcedureItsOwnDeadline(t *testing.T) {
	t.Parallel()

	interceptor := rpcmiddleware.Deadlines{Fallback: time.Nanosecond, Longer: map[string]time.Duration{
		publiraemailv1connect.EmailRendererServiceRenderEmailProcedure: time.Minute,
	}}.Interceptor()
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
func TestDeadlinesInterceptor_KeepsTheAnswerOfAHandlerThatFinished(t *testing.T) {
	t.Parallel()

	client := newRendererClient(rpcmiddleware.Deadlines{Fallback: time.Millisecond}.Interceptor(), renderer{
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
func TestDeadlinesInterceptor_LeavesAnErrorBeforeTheDeadlineAlone(t *testing.T) {
	t.Parallel()

	client := newRendererClient(rpcmiddleware.Deadlines{Fallback: time.Minute}.Interceptor(), renderer{
		serve: func(context.Context, *publiraemailv1.RenderEmailRequest) (*publiraemailv1.RenderEmailResponse, error) {
			return nil, connect.NewError(connect.CodeNotFound, "not found")
		},
	})

	_, err := client.RenderEmail(t.Context(), &publiraemailv1.RenderEmailRequest{})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("error = %v, want the handler's not_found", err)
	}
}

// A client that sends its headers and then stalls partway through the body is
// answered deadline_exceeded once the deadline passes, over HTTP/1.1 and the
// unencrypted HTTP/2 the server also takes, rather than holding the
// connection and the goroutine reading it for as long as it keeps quiet.
func TestDeadlinesMux_EndsTheReadOfAStalledBody(t *testing.T) {
	t.Parallel()

	deadlines := rpcmiddleware.Deadlines{Fallback: 100 * time.Millisecond}
	server := connect.NewServer(deadlines.Interceptor())
	publiraemailv1connect.RegisterEmailRendererServiceHandler(server, renderer{
		serve: func(context.Context, *publiraemailv1.RenderEmailRequest) (*publiraemailv1.RenderEmailResponse, error) {
			return &publiraemailv1.RenderEmailResponse{}, nil
		},
	})
	mux := http.NewServeMux()
	connecthttp.Mount(deadlines.Mux(mux), server)
	ts := httptest.NewUnstartedServer(mux)
	ts.Config.Protocols = new(http.Protocols)
	ts.Config.Protocols.SetHTTP1(true)
	ts.Config.Protocols.SetUnencryptedHTTP2(true)
	ts.Start()
	t.Cleanup(ts.Close)
	url := ts.URL + publiraemailv1connect.EmailRendererServiceRenderEmailProcedure

	t.Run("HTTP/1.1", func(t *testing.T) {
		conn, err := net.Dial("tcp", ts.Listener.Addr().String())
		if err != nil {
			t.Fatalf("dial: %v", err)
		}
		t.Cleanup(func() { _ = conn.Close() })
		if _, err := conn.Write([]byte("POST " + publiraemailv1connect.EmailRendererServiceRenderEmailProcedure + " HTTP/1.1\r\n" +
			"Host: example.com\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{\"template\":")); err != nil {
			t.Fatalf("write the stalled request: %v", err)
		}
		if err := conn.SetReadDeadline(time.Now().Add(10 * time.Second)); err != nil {
			t.Fatalf("set the client's read deadline: %v", err)
		}
		res, err := http.ReadResponse(bufio.NewReader(conn), nil)
		if errors.Is(err, os.ErrDeadlineExceeded) {
			t.Fatal("the server still holds the stalled request 10s after its deadline")
		}
		if err != nil {
			t.Fatalf("read the answer: %v", err)
		}
		_ = res.Body.Close()
		if res.StatusCode != http.StatusGatewayTimeout {
			t.Fatalf("status = %d, want 504, which is deadline_exceeded", res.StatusCode)
		}
	})

	t.Run("HTTP/2", func(t *testing.T) {
		body, stall := io.Pipe()
		t.Cleanup(func() { _ = stall.Close() })
		go func() { _, _ = stall.Write([]byte(`{"template":`)) }()
		protocols := new(http.Protocols)
		protocols.SetUnencryptedHTTP2(true)
		client := &http.Client{Transport: &http.Transport{Protocols: protocols}, Timeout: 10 * time.Second}
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, url, body)
		if err != nil {
			t.Fatalf("new request: %v", err)
		}
		req.Header.Set("Content-Type", "application/json")
		res, err := client.Do(req)
		if err != nil {
			t.Fatalf("the server still holds the stalled request: %v", err)
		}
		_ = res.Body.Close()
		if res.ProtoMajor != 2 || res.StatusCode != http.StatusGatewayTimeout {
			t.Fatalf("answer = HTTP/%d %d, want HTTP/2 504, which is deadline_exceeded", res.ProtoMajor, res.StatusCode)
		}
	})
}

// A handler that blocks past the deadline after reading the whole request is
// answered deadline_exceeded over a real HTTP/1.1 connection too, where the
// read deadline Mux sets also ends the request's context when it passes.
func TestDeadlinesMux_AnswersABlockedHandlerDeadlineExceeded(t *testing.T) {
	t.Parallel()

	deadlines := rpcmiddleware.Deadlines{Fallback: 100 * time.Millisecond}
	server := connect.NewServer(deadlines.Interceptor())
	publiraemailv1connect.RegisterEmailRendererServiceHandler(server, renderer{serve: blockUntilDone})
	mux := http.NewServeMux()
	connecthttp.Mount(deadlines.Mux(mux), server)
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)
	client := publiraemailv1connect.NewEmailRendererServiceClient(connect.NewClient(connecthttp.NewTransport(ts.Client(), ts.URL)))

	_, err := client.RenderEmail(t.Context(), &publiraemailv1.RenderEmailRequest{Template: "welcome"})
	if connect.CodeOf(err) != connect.CodeDeadlineExceeded {
		t.Fatalf("error = %v, want deadline_exceeded", err)
	}
}
