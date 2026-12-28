package imageprocessortest

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
	publiraimagev1connect "github.com/publira/publira/server/internal/proto/gen/publira/image/v1/publiraimagev1connect"
)

// StubImage is what [Stub] answers as every image it makes, a PNG by its own
// account.
const StubImage = "made by the service"

// StubMaster is the master [Stub] answers with whenever one is asked for, a JPEG
// XL by its own account.
const StubMaster = "kept by the service"

// StubSize is the height of a [StubImage], and the width of the first one of an
// answer. Each one after it is a pixel wider, because an image holds no two
// variants of one type and width.
const StubSize = 11

// Stub stands in for the image processing service where a test is about who
// asks for an uploaded image and what becomes of the answer.
type Stub struct {
	publiraimagev1connect.UnimplementedImageVariantServiceHandler

	mu               sync.Mutex
	width, height    uint32
	inspectErr       error
	cropErr          error
	inspected, crops int
}

// StartStub serves a Stub that says every image is a PNG of width by height
// until the test ends, and answers its address.
func StartStub(t *testing.T, width, height uint32) (*Stub, string) {
	t.Helper()
	stub := &Stub{width: width, height: height}
	rpc := connect.NewServer()
	publiraimagev1connect.RegisterImageVariantServiceHandler(rpc, stub)
	mux := http.NewServeMux()
	connecthttp.Mount(mux, rpc, connecthttp.WithReadMaxBytes(0))
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	return stub, server.URL
}

// Fail has the Stub answer the inspection of an image with inspect and the
// making of one with crop from now on, where nil is no failure.
func (s *Stub) Fail(inspect, crop error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.inspectErr, s.cropErr = inspect, crop
}

// Requests answers how many images the Stub was asked to inspect and to make
// images of.
func (s *Stub) Requests() (inspected, crops int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.inspected, s.crops
}

func (s *Stub) InspectImage(context.Context, *publiraimagev1.InspectImageRequest) (*publiraimagev1.InspectImageResponse, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.inspected++
	if s.inspectErr != nil {
		return nil, s.inspectErr
	}
	return &publiraimagev1.InspectImageResponse{ContentType: "image/png", Width: s.width, Height: s.height}, nil
}

func (s *Stub) CropImage(_ context.Context, req *publiraimagev1.CropImageRequest) (*publiraimagev1.CropImageResponse, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.crops++
	if s.cropErr != nil {
		return nil, s.cropErr
	}
	answer := &publiraimagev1.CropImageResponse{}
	for i := range req.GetShapes() {
		answer.Variants = append(answer.Variants, &publiraimagev1.ImageVariant{
			Image: []byte(StubImage), ContentType: "image/png", Width: StubSize + uint32(i), Height: StubSize,
			Part: &publiraimagev1.CropRect{Width: s.width, Height: s.height},
		})
	}
	if req.GetWithMaster() {
		answer.Master = &publiraimagev1.ImageMaster{Image: []byte(StubMaster), ContentType: "image/jxl", Width: s.width, Height: s.height}
	}
	return answer, nil
}
