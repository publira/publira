package testutil

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/moby/moby/client"
)

func TestStartContainerStartsAgainAfterAFailedAttempt(t *testing.T) {
	attempts := 0
	got, err := startContainer(t.Context(), time.Minute, func(context.Context) (string, error) {
		attempts++
		if attempts == 1 {
			return "", errors.New("connection reset by peer")
		}
		return "started", nil
	})
	if err != nil {
		t.Fatalf("startContainer: %v", err)
	}
	if got != "started" || attempts != 2 {
		t.Fatalf("startContainer = %q after %d attempts, want %q after 2", got, attempts, "started")
	}
}

func TestStartContainerReportsTheErrorOfEveryAttempt(t *testing.T) {
	failures := []error{errors.New("connection reset by peer"), errors.New("toomanyrequests")}
	attempts := 0
	_, err := startContainer(t.Context(), time.Minute, func(context.Context) (string, error) {
		attempts++
		return "", failures[attempts-1]
	})
	if attempts != len(failures) {
		t.Fatalf("attempts = %d, want %d", attempts, len(failures))
	}
	for _, failure := range failures {
		if !errors.Is(err, failure) {
			t.Errorf("error = %v, want it to hold %q", err, failure)
		}
	}
}

func TestStartContainerGivesEveryAttemptAContextOfItsOwn(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		attempts := 0
		_, err := startContainer(t.Context(), time.Minute, func(ctx context.Context) (string, error) {
			attempts++
			if attempts == 1 {
				<-ctx.Done()
			}
			return "", ctx.Err()
		})
		if err != nil {
			t.Fatalf("startContainer: %v, want the second attempt not to inherit the first one's deadline", err)
		}
	})
}

func TestStartContainerStopsAtOnceWithoutADockerDaemon(t *testing.T) {
	attempts := 0
	_, err := startContainer(t.Context(), time.Minute, func(context.Context) (string, error) {
		attempts++
		return "", errors.New("Cannot connect to the Docker daemon at unix:///var/run/docker.sock")
	})
	if attempts != 1 {
		t.Fatalf("attempts = %d, want 1", attempts)
	}
	if !isDockerUnavailable(err) {
		t.Fatalf("error = %v, want one that skips the test", err)
	}
}

func TestPullImageReportsAFailureDuringTheDownload(t *testing.T) {
	const reason = "toomanyrequests: You have reached your pull rate limit"
	daemon := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/images/create") {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		_, _ = io.WriteString(w, `{"status":"Pulling from library/postgres"}`+"\n"+
			`{"errorDetail":{"message":"`+reason+`"},"error":"`+reason+`"}`+"\n")
	}))
	t.Cleanup(daemon.Close)
	docker, err := client.New(client.WithHost("tcp://"+daemon.Listener.Addr().String()), client.WithAPIVersion("1.54"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = docker.Close() })

	err = pullImage(t.Context(), docker, "postgres:18")
	if err == nil || !strings.Contains(err.Error(), reason) {
		t.Fatalf("pullImage = %v, want %q", err, reason)
	}
}

func TestAnAnswerFromTheDockerDaemonIsNotAMissingDaemon(t *testing.T) {
	for _, message := range []string{
		"Error response from daemon: failed to resolve reference: dial tcp: lookup registry-1.docker.io: no such host",
		"Error response from daemon: No such image: postgres:18: pull postgres:18: lookup registry-1.docker.io: no such host",
	} {
		if isDockerUnavailable(errors.New(message)) {
			t.Errorf("%q would skip the test instead of failing it", message)
		}
	}
	if err := errors.New("error during connect: dial tcp: lookup docker: no such host"); !isDockerUnavailable(err) {
		t.Errorf("%q would fail the test instead of skipping it", err)
	}
}
