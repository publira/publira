package gcs_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"slices"
	"testing"

	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storage/gcs"
	"github.com/publira/publira/server/internal/storagesettings"
	"github.com/publira/publira/server/internal/testutil"
)

func newEmulatedStorage(t *testing.T, publicBaseURL string) (*gcs.Storage, string) {
	t.Helper()
	env := testutil.StartFakeGCS(t)
	bucket := env.CreateBucket(t)
	store, err := gcs.New(context.Background(), gcs.Config{
		Bucket:        bucket,
		PublicBaseURL: publicBaseURL,
		Options:       env.Options(),
	})
	if err != nil {
		t.Fatalf("gcs.New: %v", err)
	}
	return store, bucket
}

func TestStorageUploadsOpensListsAndDeletes(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	store, bucket := newEmulatedStorage(t, "")

	uploaded, err := store.Upload(ctx, storage.UploadRequest{
		ObjectKey:   "/tenants/a/hello.txt",
		ContentType: "text/plain",
		Data:        []byte("Hello Cloud Storage"),
	})
	if err != nil {
		t.Fatalf("Upload: %v", err)
	}
	want := storage.UploadResult{Provider: "gcs", ObjectKey: "tenants/a/hello.txt", URL: "gs://" + bucket + "/tenants/a/hello.txt", SizeBytes: 19}
	if uploaded != want {
		t.Fatalf("Upload = %+v, want %+v", uploaded, want)
	}

	body, err := store.Open(ctx, "tenants/a/hello.txt")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	read, err := io.ReadAll(body)
	_ = body.Close()
	if err != nil || string(read) != "Hello Cloud Storage" {
		t.Fatalf("Open read %q, %v, want what was uploaded", read, err)
	}
	reader, err := store.Read(ctx, "tenants/a/hello.txt")
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	_ = reader.Close()
	if reader.Attrs.ContentType != "text/plain" || reader.Attrs.Size != 19 {
		t.Fatalf("Read attrs = %q, %d, want the content type and size uploaded", reader.Attrs.ContentType, reader.Attrs.Size)
	}

	if _, err := store.Open(ctx, "tenants/a/missing.txt"); !errors.Is(err, storage.ErrObjectNotFound) {
		t.Fatalf("Open(missing) error = %v, want %v", err, storage.ErrObjectNotFound)
	}

	if err := store.Delete(ctx, []string{"tenants/a/hello.txt", "tenants/a/missing.txt"}); err != nil {
		t.Fatalf("Delete, a missing key included: %v", err)
	}
	if _, err := store.Open(ctx, "tenants/a/hello.txt"); !errors.Is(err, storage.ErrObjectNotFound) {
		t.Fatalf("Open after Delete error = %v, want %v", err, storage.ErrObjectNotFound)
	}
}

func TestStorageAddressesAnObjectUnderThePublicBaseURL(t *testing.T) {
	t.Parallel()
	store, _ := newEmulatedStorage(t, "https://cdn.example.com/objects/")

	uploaded, err := store.Upload(context.Background(), storage.UploadRequest{ObjectKey: "tenants/a/b.png", ContentType: "image/png", Data: []byte{1}})
	if err != nil {
		t.Fatalf("Upload: %v", err)
	}
	if uploaded.URL != "https://cdn.example.com/objects/tenants/a/b.png" {
		t.Fatalf("Upload URL = %q, want it under the public base URL", uploaded.URL)
	}
}

// The orphan sweep walks a prefix page by page, resuming from the cursor the
// page before handed back.
func TestStorageListsAPrefixPageByPage(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	store, _ := newEmulatedStorage(t, "")

	var wantKeys []string
	for i := range 5 {
		key := fmt.Sprintf("tenants/a/%d.txt", i)
		wantKeys = append(wantKeys, key)
		if _, err := store.Upload(ctx, storage.UploadRequest{ObjectKey: key, ContentType: "text/plain", Data: []byte("x")}); err != nil {
			t.Fatalf("Upload(%s): %v", key, err)
		}
	}
	if _, err := store.Upload(ctx, storage.UploadRequest{ObjectKey: "elsewhere/x.txt", ContentType: "text/plain", Data: []byte("x")}); err != nil {
		t.Fatalf("Upload(elsewhere): %v", err)
	}

	var gotKeys []string
	cursor, pages := "", 0
	for {
		page, err := store.List(ctx, storage.ListRequest{Prefix: "tenants/", Cursor: cursor, Limit: 2})
		if err != nil {
			t.Fatalf("List: %v", err)
		}
		pages++
		for _, object := range page.Objects {
			gotKeys = append(gotKeys, object.ObjectKey)
			if object.SizeBytes != 1 || object.LastModified.IsZero() {
				t.Fatalf("List object = %+v, want its size and update time", object)
			}
		}
		if page.NextCursor == "" {
			break
		}
		cursor = page.NextCursor
	}
	slices.Sort(gotKeys)
	if !slices.Equal(gotKeys, wantKeys) {
		t.Fatalf("List keys = %v, want %v", gotKeys, wantKeys)
	}
	if pages != 3 {
		t.Fatalf("List took %d pages of 2, want 3", pages)
	}
}

func TestConnectionTesterPassesEveryCheckOnAWritableBucket(t *testing.T) {
	t.Parallel()
	env := testutil.StartFakeGCS(t)
	bucket := env.CreateBucket(t)

	checks, err := gcs.NewConnectionTester(env.Options()...).TestConnection(context.Background(),
		storagesettings.Settings{Backend: storagesettings.BackendGCS, Bucket: bucket}, storagesettings.Credentials{})
	if err != nil {
		t.Fatalf("TestConnection: %v", err)
	}
	want := []storagesettings.Operation{
		storagesettings.OperationPutObject,
		storagesettings.OperationGetObject,
		storagesettings.OperationListObjects,
		storagesettings.OperationDeleteObject,
	}
	if len(checks) != len(want) {
		t.Fatalf("TestConnection = %+v, want the four operations", checks)
	}
	for i, check := range checks {
		if check.Operation != want[i] || !check.Succeeded() {
			t.Fatalf("check %d = %+v, want %v to succeed", i, check, want[i])
		}
	}

	// The probe is gone again.
	client, err := gcs.New(context.Background(), gcs.Config{Bucket: bucket, Options: env.Options()})
	if err != nil {
		t.Fatalf("gcs.New: %v", err)
	}
	page, err := client.List(context.Background(), storage.ListRequest{Prefix: storagesettings.ProbeKeyPrefix})
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(page.Objects) != 0 {
		t.Fatalf("probe objects left behind: %+v", page.Objects)
	}
}

func TestConnectionTesterReportsABucketThatDoesNotExist(t *testing.T) {
	t.Parallel()
	env := testutil.StartFakeGCS(t)

	checks, err := gcs.NewConnectionTester(env.Options()...).TestConnection(context.Background(),
		storagesettings.Settings{Backend: storagesettings.BackendGCS, Bucket: "publira-missing-bucket"}, storagesettings.Credentials{})
	if err != nil {
		t.Fatalf("TestConnection: %v", err)
	}
	failed, ok := storagesettings.Failed(checks)
	if !ok || failed.Operation != storagesettings.OperationPutObject || failed.Reason != "STORAGE_TEST_BUCKET_NOT_FOUND" {
		t.Fatalf("TestConnection = %+v, want the write refused for a bucket that does not exist", checks)
	}
	if len(checks) != 1 {
		t.Fatalf("TestConnection = %+v, want nothing attempted after the refused write", checks)
	}
}
