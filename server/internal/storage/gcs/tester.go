package gcs

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	gcstorage "cloud.google.com/go/storage"
	"google.golang.org/api/googleapi"
	"google.golang.org/api/iterator"
	"google.golang.org/api/option"

	"github.com/publira/publira/server/internal/orphanimages"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/storagesettings"
)

// connectionTestTimeout bounds one operation of the test, as it does for the
// S3 backend.
const connectionTestTimeout = 10 * time.Second

// ConnectionTester exercises a Cloud Storage configuration against the bucket
// it addresses, as [storagesettings.Tester].
type ConnectionTester struct {
	timeout time.Duration
	// options are added to every client the tester builds, for a test that
	// points it at an emulator.
	options []option.ClientOption
}

func NewConnectionTester(options ...option.ClientOption) *ConnectionTester {
	return &ConnectionTester{timeout: connectionTestTimeout, options: options}
}

// TestConnection writes a probe object, reads it back, finds it in a listing,
// and takes it away again — the four operations Publira performs on a bucket,
// in the order that lets each one answer for itself.
func (t *ConnectionTester) TestConnection(
	ctx context.Context,
	settings storagesettings.Settings,
	credentials storagesettings.Credentials,
) ([]storagesettings.Check, error) {
	client, err := NewClient(ctx, Config{
		Bucket:            settings.Bucket,
		ServiceAccountKey: credentials.ServiceAccountKey,
		Options:           t.options,
	})
	// The client looks for Application Default Credentials as it is built, so
	// a process that has none fails here rather than on the first request. It
	// is the write that could not be signed, and the operator is told so.
	if err != nil {
		return []storagesettings.Check{check(storagesettings.OperationPutObject, err)}, nil
	}
	defer client.Close() //nolint:errcheck
	bucket := client.Bucket(settings.Bucket)
	key, err := storagesettings.NewProbeKey()
	if err != nil {
		return nil, err
	}

	checks := make([]storagesettings.Check, 0, 4)
	putErr := t.putProbe(ctx, bucket, key)
	checks = append(checks, check(storagesettings.OperationPutObject, putErr))
	// Nothing below has an object to work on when the write was refused, and
	// there is nothing left behind to clean up either.
	if putErr != nil {
		return checks, nil
	}

	checks = append(checks, check(storagesettings.OperationGetObject, t.getProbe(ctx, bucket, key)))
	checks = append(checks, check(storagesettings.OperationListObjects, t.listProbe(ctx, bucket, key)))
	// The delete is attempted whatever the two before it answered: the probe
	// is Publira's own object, and leaving it in an operator's bucket is not
	// something a failed read excuses.
	checks = append(checks, check(storagesettings.OperationDeleteObject, t.deleteProbe(ctx, bucket, key)))
	return checks, nil
}

func (t *ConnectionTester) putProbe(ctx context.Context, bucket *gcstorage.BucketHandle, key string) error {
	opCtx, cancel := context.WithTimeout(ctx, t.timeout)
	defer cancel()
	return Put(opCtx, bucket, key, "text/plain", storagesettings.ProbeBody)
}

func (t *ConnectionTester) getProbe(ctx context.Context, bucket *gcstorage.BucketHandle, key string) error {
	opCtx, cancel := context.WithTimeout(ctx, t.timeout)
	defer cancel()

	r, err := bucket.Object(key).NewReader(opCtx)
	if err != nil {
		return err
	}
	defer r.Close() //nolint:errcheck
	// One byte past the probe is enough to tell a longer body apart.
	body, err := io.ReadAll(io.LimitReader(r, int64(len(storagesettings.ProbeBody))+1))
	if err != nil {
		return err
	}
	if !bytes.Equal(body, storagesettings.ProbeBody) {
		return storagesettings.ErrProbeAltered
	}
	return nil
}

func (t *ConnectionTester) listProbe(ctx context.Context, bucket *gcstorage.BucketHandle, key string) error {
	opCtx, cancel := context.WithTimeout(ctx, t.timeout)
	defer cancel()

	// The sweep lists the whole of its prefix, and an IAM condition on the
	// object name can allow the probe's own listing while refusing that one.
	sweep := bucket.Objects(opCtx, &gcstorage.Query{Prefix: orphanimages.DefaultPrefix})
	if _, err := sweep.Next(); err != nil && !errors.Is(err, iterator.Done) {
		return err
	}
	probe := bucket.Objects(opCtx, &gcstorage.Query{Prefix: key})
	for {
		attrs, err := probe.Next()
		if errors.Is(err, iterator.Done) {
			return storagesettings.ErrProbeUnlisted
		}
		if err != nil {
			return err
		}
		if attrs.Name == key {
			return nil
		}
	}
}

func (t *ConnectionTester) deleteProbe(ctx context.Context, bucket *gcstorage.BucketHandle, key string) error {
	opCtx, cancel := context.WithTimeout(ctx, t.timeout)
	defer cancel()
	// The object was just written, so its absence here is not a delete that
	// worked: something else took it first.
	return bucket.Object(key).Delete(opCtx)
}

func check(operation storagesettings.Operation, err error) storagesettings.Check {
	return storagesettings.Check{Operation: operation, Reason: TestFailureReason(err)}
}

// TestFailureReason classifies a connection test failure into a stable API
// reason. The provider's own message never travels with it: it can quote the
// request it was given.
func TestFailureReason(err error) string {
	switch {
	case err == nil:
		return ""
	case errors.Is(err, storagesettings.ErrProbeUnlisted), errors.Is(err, gcstorage.ErrObjectNotExist):
		return rpcerrors.ReasonStorageTestObjectMissing
	case errors.Is(err, storagesettings.ErrProbeAltered):
		return rpcerrors.ReasonStorageTestObjectAltered
	case errors.Is(err, gcstorage.ErrBucketNotExist):
		return rpcerrors.ReasonStorageTestBucketNotFound
	case errors.Is(err, context.DeadlineExceeded):
		return rpcerrors.ReasonStorageTestTimeout
	}

	var apiErr *googleapi.Error
	if errors.As(err, &apiErr) {
		switch apiErr.Code {
		case http.StatusUnauthorized:
			return rpcerrors.ReasonStorageTestCredentials
		case http.StatusForbidden:
			return rpcerrors.ReasonStorageTestPermission
		case http.StatusNotFound:
			return rpcerrors.ReasonStorageTestBucketNotFound
		}
	}

	var dnsErr *net.DNSError
	var netErr net.Error
	if errors.As(err, &dnsErr) || errors.As(err, &netErr) {
		return rpcerrors.ReasonStorageTestConnection
	}
	// A credential that could not be found, or whose token Google refused,
	// fails before the request it was for goes out, and carries no status of
	// the bucket's to match on.
	if message := strings.ToLower(err.Error()); strings.Contains(message, "credential") || strings.Contains(message, "oauth2") {
		return rpcerrors.ReasonStorageTestCredentials
	}
	return rpcerrors.ReasonStorageTestUnknown
}
