package s3_test

import (
	"bytes"
	"errors"
	"io"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	awss3 "github.com/aws/aws-sdk-go-v2/service/s3"

	"github.com/publira/publira/server/internal/storage"
	"github.com/publira/publira/server/internal/storage/s3"
	"github.com/publira/publira/server/internal/testutil"
)

func TestS3Storage_Integration(t *testing.T) {
	env := testutil.StartRustFS(t)
	env.CreateBucket(t)

	cfg := s3.Config{
		Bucket:         env.Bucket,
		Region:         env.Region,
		Endpoint:       env.Endpoint,
		ForcePathStyle: true,
	}
	s3Store, err := s3.New(t.Context(), cfg)
	if err != nil {
		t.Fatalf("s3.New: %v", err)
	}

	uploadReq := storage.UploadRequest{
		ObjectKey:   "test/hello.txt",
		Data:        []byte("Hello RustFS S3"),
		ContentType: "text/plain",
	}
	res, err := s3Store.Upload(t.Context(), uploadReq)
	if err != nil {
		t.Fatalf("s3Store.Upload: %v", err)
	}

	if res.Provider != "s3" {
		t.Errorf("got Provider %q, want %q", res.Provider, "s3")
	}
	if res.ObjectKey != "test/hello.txt" {
		t.Errorf("got ObjectKey %q, want %q", res.ObjectKey, "test/hello.txt")
	}
	if res.SizeBytes != int64(len(uploadReq.Data)) {
		t.Errorf("got SizeBytes %d, want %d", res.SizeBytes, len(uploadReq.Data))
	}

	body, err := s3Store.Open(t.Context(), uploadReq.ObjectKey)
	if err != nil {
		t.Fatalf("s3Store.Open: %v", err)
	}
	defer func() { _ = body.Close() }()
	stored, err := io.ReadAll(body)
	if err != nil {
		t.Fatalf("read the stored object: %v", err)
	}
	if !bytes.Equal(stored, uploadReq.Data) {
		t.Errorf("got stored body %q, want %q", stored, uploadReq.Data)
	}

	// Storage has no method that answers an object's content type, so the
	// store is asked for it directly.
	client, err := s3.NewClient(t.Context(), cfg)
	if err != nil {
		t.Fatalf("s3.NewClient: %v", err)
	}
	head, err := client.HeadObject(t.Context(), &awss3.HeadObjectInput{
		Bucket: aws.String(env.Bucket),
		Key:    aws.String(uploadReq.ObjectKey),
	})
	if err != nil {
		t.Fatalf("client.HeadObject: %v", err)
	}
	if got := aws.ToString(head.ContentType); got != uploadReq.ContentType {
		t.Errorf("got stored Content-Type %q, want %q", got, uploadReq.ContentType)
	}

	missing, err := s3Store.Open(t.Context(), "test/never-written.txt")
	if err == nil {
		_ = missing.Close()
	}
	if !errors.Is(err, storage.ErrObjectNotFound) {
		t.Errorf("s3Store.Open(missing key) error = %v, want %v", err, storage.ErrObjectNotFound)
	}

	listReq := storage.ListRequest{Prefix: "test/"}
	listed, err := s3Store.List(t.Context(), listReq)
	if err != nil {
		t.Fatalf("s3Store.List before the delete: %v", err)
	}
	if len(listed.Objects) != 1 || listed.Objects[0].ObjectKey != uploadReq.ObjectKey {
		t.Fatalf("got objects %+v before the delete, want %q alone", listed.Objects, uploadReq.ObjectKey)
	}
	if err := s3Store.Delete(t.Context(), []string{uploadReq.ObjectKey}); err != nil {
		t.Fatalf("s3Store.Delete: %v", err)
	}
	listed, err = s3Store.List(t.Context(), listReq)
	if err != nil {
		t.Fatalf("s3Store.List after the delete: %v", err)
	}
	if len(listed.Objects) != 0 {
		t.Errorf("got objects %+v after the delete, want none", listed.Objects)
	}
}
