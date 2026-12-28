package testutil

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"sync"
	"testing"
	"time"

	gcstorage "cloud.google.com/go/storage"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/wait"
	"google.golang.org/api/option"
)

// defaultFakeGCSImage is the Cloud Storage emulator the GCS backend is tested
// against. The annotation is what Renovate reads to move it.
// renovate: datasource=docker
const defaultFakeGCSImage = "fsouza/fake-gcs-server:1.56.1@sha256:797ce226d62f947c009dc40246b30cfb456b8473d8241407f9d6f2c04e4d69ef"

// FakeGCSEnv is a running Cloud Storage emulator.
type FakeGCSEnv struct {
	Container testcontainers.Container
	// Endpoint is the emulator's JSON API, as option.WithEndpoint takes it.
	Endpoint string
}

var (
	sharedFakeGCSMu  sync.Mutex
	sharedFakeGCSEnv *FakeGCSEnv
	sharedFakeGCSErr error
)

// StartFakeGCS starts or returns a shared Cloud Storage emulator for
// integration tests. Skips when -short is set or Docker is unavailable.
func StartFakeGCS(t *testing.T) *FakeGCSEnv {
	t.Helper()
	if testing.Short() {
		t.Skip("skipping Cloud Storage emulator integration test in short mode")
	}

	sharedFakeGCSMu.Lock()
	defer sharedFakeGCSMu.Unlock()

	if sharedFakeGCSEnv == nil && sharedFakeGCSErr == nil {
		sharedFakeGCSEnv, sharedFakeGCSErr = startContainer(context.Background(), containerStartTimeout, startFakeGCS)
	}
	if sharedFakeGCSErr != nil {
		if isDockerUnavailable(sharedFakeGCSErr) {
			t.Skipf("skipping Cloud Storage emulator integration test: Docker unavailable: %v", sharedFakeGCSErr)
		}
		t.Fatalf("fake-gcs-server testcontainer: %v", sharedFakeGCSErr)
	}
	return sharedFakeGCSEnv
}

func startFakeGCS(ctx context.Context) (*FakeGCSEnv, error) {
	container, err := testcontainers.GenericContainer(ctx, testcontainers.GenericContainerRequest{
		ContainerRequest: testcontainers.ContainerRequest{
			Image:        defaultFakeGCSImage,
			ExposedPorts: []string{"4443/tcp"},
			Cmd:          []string{"-scheme", "http", "-port", "4443", "-backend", "memory"},
			WaitingFor:   wait.ForHTTP("/storage/v1/b").WithPort("4443/tcp").WithStartupTimeout(time.Minute),
		},
		Started: true,
	})
	if err != nil {
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("start fake-gcs-server container: %w", withPullError(ctx, defaultFakeGCSImage, err))
	}
	host, err := container.Host(ctx)
	if err != nil {
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("fake-gcs-server host: %w", err)
	}
	port, err := container.MappedPort(ctx, "4443/tcp")
	if err != nil {
		_ = testcontainers.TerminateContainer(container)
		return nil, fmt.Errorf("fake-gcs-server mapped port: %w", err)
	}
	return &FakeGCSEnv{
		Container: container,
		Endpoint:  fmt.Sprintf("http://%s:%s/storage/v1/", host, port.Port()),
	}, nil
}

// Options point a Cloud Storage client at the emulator, which checks no
// credential. Reads go through the JSON API as well: the emulator serves the
// XML API's reads only on the host name it is told it is reached on, which a
// container's mapped port is not known in time to be.
func (e *FakeGCSEnv) Options() []option.ClientOption {
	return []option.ClientOption{option.WithEndpoint(e.Endpoint), option.WithoutAuthentication(), gcstorage.WithJSONReads()}
}

// CreateBucket creates a bucket of its own for the calling test, so tests
// sharing the emulator never see each other's objects.
func (e *FakeGCSEnv) CreateBucket(t *testing.T) string {
	t.Helper()
	suffix := make([]byte, 6)
	if _, err := rand.Read(suffix); err != nil {
		t.Fatalf("name bucket: %v", err)
	}
	bucket := "publira-test-" + hex.EncodeToString(suffix)

	ctx := context.Background()
	client, err := gcstorage.NewClient(ctx, e.Options()...)
	if err != nil {
		t.Fatalf("fake-gcs-server client: %v", err)
	}
	defer client.Close() //nolint:errcheck
	if err := client.Bucket(bucket).Create(ctx, "publira-test", nil); err != nil {
		t.Fatalf("create bucket %q: %v", bucket, err)
	}
	return bucket
}
