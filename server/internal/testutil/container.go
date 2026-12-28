package testutil

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/moby/moby/api/pkg/authconfig"
	"github.com/moby/moby/client"
	"github.com/testcontainers/testcontainers-go"
)

// containerStartAttempts is how many times a container is started before the
// test that asked for it fails: one reset connection while the image is pulled
// or built fails the first attempt and not the test.
const containerStartAttempts = 2

// containerStartTimeout bounds one attempt at a container whose image is only
// pulled, not built.
const containerStartTimeout = 3 * time.Minute

// startContainer returns what start does, calling it a second time when the
// first attempt fails, and the errors of both when the second fails too.
// Without a Docker daemon it returns the first error at once. Each attempt has
// a context of its own that ends after timeout, and start leaves no container
// behind when it fails.
func startContainer[T any](ctx context.Context, timeout time.Duration, start func(context.Context) (T, error)) (T, error) {
	attempt := func() (T, error) {
		ctx, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()
		return start(ctx)
	}

	var none T
	var errs []error
	for range containerStartAttempts {
		started, err := attempt()
		if err == nil {
			return started, nil
		}
		if isDockerUnavailable(err) {
			return none, err
		}
		errs = append(errs, err)
	}
	return none, errors.Join(errs...)
}

// withPullError adds the reason image could not be pulled to an err that only
// says the image is missing. The daemon reports a failure during the download
// in the body of a pull it has accepted, and testcontainers discards that body,
// so the reason is read from another pull. One that succeeds leaves the image
// in place for the next attempt.
func withPullError(ctx context.Context, image string, err error) error {
	if !isImageMissing(err) {
		return err
	}
	docker, dockerErr := testcontainers.NewDockerClientWithOpts(ctx)
	if dockerErr != nil {
		return err
	}
	defer docker.Close() //nolint:errcheck
	if pullErr := pullImage(ctx, docker.Client, image); pullErr != nil {
		return fmt.Errorf("%w: pull %s: %w", err, image, pullErr)
	}
	return err
}

func pullImage(ctx context.Context, docker *client.Client, image string) error {
	var options client.ImagePullOptions
	if _, auth, err := testcontainers.DockerImageAuth(ctx, image); err == nil {
		if options.RegistryAuth, err = authconfig.Encode(auth); err != nil {
			return fmt.Errorf("encode registry credentials: %w", err)
		}
	}
	pull, err := docker.ImagePull(ctx, image, options)
	if err != nil {
		return err
	}
	return pull.Wait(ctx)
}

func isImageMissing(err error) bool {
	return strings.Contains(strings.ToLower(err.Error()), "no such image")
}
