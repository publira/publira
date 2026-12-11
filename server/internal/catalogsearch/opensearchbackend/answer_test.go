package opensearchbackend

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBoundedTransportEndsAnAnswerAtItsBound(t *testing.T) {
	t.Parallel()

	client := &http.Client{Transport: boundedTransport{base: http.DefaultTransport}}
	resp, err := client.Get(endlessServer(t, http.StatusOK))
	if err != nil {
		t.Fatalf("GET: %v", err)
	}
	defer resp.Body.Close() //nolint:errcheck
	answer, err := io.ReadAll(resp.Body)
	if !errors.Is(err, errAnswerTooLarge) || len(answer) != maxAnswerBytes {
		t.Fatalf("read %d bytes with %v, want %d with errAnswerTooLarge", len(answer), err, maxAnswerBytes)
	}
	if n, err := resp.Body.Read(make([]byte, 1)); n != 0 || !errors.Is(err, errAnswerTooLarge) {
		t.Fatalf("read past the bound = %d, %v, want errAnswerTooLarge", n, err)
	}
}

func TestBoundedTransportPassesAnAnswerWithinItsBound(t *testing.T) {
	t.Parallel()

	const body = `{"acknowledged":true}`
	client := &http.Client{Transport: boundedTransport{base: http.DefaultTransport}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(server.Close)
	resp, err := client.Get(server.URL)
	if err != nil {
		t.Fatalf("GET: %v", err)
	}
	defer resp.Body.Close() //nolint:errcheck
	if answer, err := io.ReadAll(resp.Body); err != nil || string(answer) != body {
		t.Fatalf("read %q with %v, want %q", answer, err, body)
	}
}
