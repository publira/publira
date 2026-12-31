package imageprocessor

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/propagation"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/imageproc"
	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
	publiraimagev1connect "github.com/publira/publira/server/internal/proto/gen/publira/image/v1/publiraimagev1connect"
	"github.com/publira/publira/server/internal/rpcerrors"
)

type converterStub struct {
	publiraimagev1connect.UnimplementedImageConverterServiceHandler
	convert func(*publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error)
}

func (s converterStub) ConvertImage(_ context.Context, req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
	return s.convert(req)
}

type variantsStub struct {
	publiraimagev1connect.UnimplementedImageVariantServiceHandler
	preview func(*publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error)
	page    func(*publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error)
	inspect func(*publiraimagev1.InspectImageRequest) (*publiraimagev1.InspectImageResponse, error)
	crop    func(*publiraimagev1.CropImageRequest) (*publiraimagev1.CropImageResponse, error)
}

func (s variantsStub) InspectImage(_ context.Context, req *publiraimagev1.InspectImageRequest) (*publiraimagev1.InspectImageResponse, error) {
	return s.inspect(req)
}

func (s variantsStub) CropImage(_ context.Context, req *publiraimagev1.CropImageRequest) (*publiraimagev1.CropImageResponse, error) {
	return s.crop(req)
}

func (s variantsStub) GeneratePageVariants(_ context.Context, req *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
	return s.page(req)
}

func (s variantsStub) RenderEpisodePreview(_ context.Context, req *publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error) {
	return s.preview(req)
}

func newVariantService(t *testing.T, stub variantsStub) string {
	t.Helper()
	rpc := connect.NewServer()
	publiraimagev1connect.RegisterImageVariantServiceHandler(rpc, stub)
	mux := http.NewServeMux()
	connecthttp.Mount(mux, rpc)
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	return server.URL
}

// newService serves convert, and hands the headers of each request to
// observed when it is given.
func newService(t *testing.T, convert func(*publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error), observed func(http.Header)) string {
	t.Helper()
	rpc := connect.NewServer()
	publiraimagev1connect.RegisterImageConverterServiceHandler(rpc, converterStub{convert: convert})
	mux := http.NewServeMux()
	connecthttp.Mount(mux, rpc, connecthttp.WithReadMaxBytes(0))
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if observed != nil {
			observed(r.Header)
		}
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func TestConvertSendsTheOriginalAndItsTransform(t *testing.T) {
	var got *publiraimagev1.ConvertImageRequest
	url := newService(t, func(req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
		got = req
		return &publiraimagev1.ConvertImageResponse{Image: []byte("rendition"), ContentType: "image/avif"}, nil
	}, nil)

	rendition, err := NewClient(url+"/", 1, 1<<20).Convert(t.Context(), Request{
		Original:    []byte("original"),
		ContentType: "image/jpeg",
		Format:      FormatAVIF,
		Width:       640,
		Height:      480,
		Quality:     70,
	})
	if err != nil {
		t.Fatalf("Convert: %v", err)
	}
	if string(rendition.Data) != "rendition" || rendition.ContentType != "image/avif" {
		t.Fatalf("rendition = %+v", rendition)
	}
	want := &publiraimagev1.ConvertImageRequest{
		Original:    []byte("original"),
		ContentType: "image/jpeg",
		Format:      publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF,
		Width:       640,
		Height:      480,
		Quality:     70,
	}
	if !proto.Equal(got, want) {
		t.Fatalf("request = %v, want %v", got, want)
	}
}

// The errors the contract lays on the image are told from those that say
// nothing about it, which another try may not get.
func TestConvertTellsARefusedImageFromAFailedService(t *testing.T) {
	refused := func(code connect.Code, reason string) error {
		return rpcerrors.NewErrorInfoError(code, errors.New("refused"), reason)
	}
	for _, tc := range []struct {
		name string
		err  error
		want error
	}{
		{"unsupported format", refused(connect.CodeInvalidArgument, "UNSUPPORTED_FORMAT"), ErrRefused},
		{"unsupported conversion", refused(connect.CodeInvalidArgument, "UNSUPPORTED_CONVERSION"), ErrRefused},
		{"unsupported feature", refused(connect.CodeInvalidArgument, "UNSUPPORTED_FEATURE"), ErrRefused},
		{"malformed", refused(connect.CodeInvalidArgument, "MALFORMED_IMAGE"), ErrRefused},
		{"an original past a limit", refused(connect.CodeResourceExhausted, "IMAGE_TOO_LARGE"), ErrTooLarge},
		{"a rendition past a limit", connect.NewError(connect.CodeResourceExhausted, "too large"), ErrOutputTooLarge},
		{"animated", refused(connect.CodeInvalidArgument, "ANIMATED_IMAGE"), ErrAnimated},
		{"better as it is stored", refused(connect.CodeInvalidArgument, "DELIVER_AS_STORED"), imageproc.ErrDeliverAsStored},
		{"a request that makes no sense", connect.NewError(connect.CodeInvalidArgument, "quality"), nil},
		{"overloaded", refused(connect.CodeUnavailable, "OVERLOADED"), ErrNotStarted},
		{"stopping", refused(connect.CodeUnavailable, "SHUTTING_DOWN"), ErrNotStarted},
		{"unavailable for no stated reason", connect.NewError(connect.CodeUnavailable, "gone"), nil},
		{"too slow", connect.NewError(connect.CodeDeadlineExceeded, "too slow"), nil},
		{"internal", connect.NewError(connect.CodeInternal, "panicked"), nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			url := newService(t, func(*publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
				return nil, tc.err
			}, nil)
			_, err := NewClient(url, 1, 1<<20).Convert(t.Context(), Request{Format: FormatWebP})
			if err == nil {
				t.Fatal("no error")
			}
			for _, sentinel := range []error{ErrRefused, ErrTooLarge, ErrOutputTooLarge, ErrAnimated, imageproc.ErrDeliverAsStored, ErrNotStarted} {
				if got, want := errors.Is(err, sentinel), tc.want != nil && errors.Is(tc.want, sentinel); got != want {
					t.Errorf("errors.Is(%v, %v) = %v, want %v", err, sentinel, got, want)
				}
			}
			if connect.CodeOf(err) != connect.CodeOf(tc.err) {
				t.Errorf("code = %v, want %v", connect.CodeOf(err), connect.CodeOf(tc.err))
			}
		})
	}
}

// A service that does not know the format answers as it does to a request that
// makes no sense, and every time.
func TestConvertTakesAFormatTheServiceDoesNotKnowForARefusal(t *testing.T) {
	var got publiraimagev1.OutputFormat
	url := newService(t, func(req *publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
		got = req.GetFormat()
		return nil, connect.NewError(connect.CodeInvalidArgument, "format names no output format")
	}, nil)
	_, err := NewClient(url, 1, 1<<20).Convert(t.Context(), Request{Format: FormatJPEGOrPNG})
	if !errors.Is(err, ErrRefused) || got != publiraimagev1.OutputFormat_OUTPUT_FORMAT_JPEG_OR_PNG {
		t.Fatalf("asked for %v: error = %v, want ErrRefused", got, err)
	}
}

func TestConvertReadsNoRenditionPastItsLimit(t *testing.T) {
	const limit = 64 << 10
	size := limit
	url := newService(t, func(*publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
		return &publiraimagev1.ConvertImageResponse{Image: make([]byte, size), ContentType: "image/webp"}, nil
	}, nil)
	client := NewClient(url, 1, limit)

	if _, err := client.Convert(t.Context(), Request{Format: FormatWebP}); err != nil {
		t.Fatalf("a rendition at the limit: %v", err)
	}
	size = 2 * limit
	if _, err := client.Convert(t.Context(), Request{Format: FormatWebP}); !errors.Is(err, ErrRefused) {
		t.Fatalf("a rendition past the limit: error = %v, want ErrRefused", err)
	}
}

func TestConvertRefusesAnAnswerWithoutAnImage(t *testing.T) {
	url := newService(t, func(*publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
		return &publiraimagev1.ConvertImageResponse{ContentType: "image/webp"}, nil
	}, nil)
	if _, err := NewClient(url, 1, 1<<20).Convert(t.Context(), Request{Format: FormatWebP}); err == nil {
		t.Fatal("no error")
	}
}

func TestRenderEpisodePreview(t *testing.T) {
	variant := &publiraimagev1.ImageVariant{Image: []byte("preview"), ContentType: "image/jpeg", Width: 43, Height: 64}
	for _, tc := range []struct {
		name    string
		preview *publiraimagev1.ImageVariant
		err     error
		want    error
	}{
		{name: "rendered", preview: variant},
		{name: "refused", err: rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("refused"), "MALFORMED_IMAGE"), want: ErrRefused},
		{name: "answered without a preview"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			url := newVariantService(t, variantsStub{preview: func(req *publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error) {
				if got := string(req.GetImage()); got != "page" {
					t.Errorf("page = %q", got)
				}
				return &publiraimagev1.RenderEpisodePreviewResponse{Preview: tc.preview}, tc.err
			}})
			got, err := NewClient(url, 1, 1<<20).RenderEpisodePreview(t.Context(), []byte("page"))
			if tc.preview == nil {
				if err == nil || tc.want != nil && !errors.Is(err, tc.want) {
					t.Fatalf("error = %v, want %v", err, tc.want)
				}
				return
			}
			if err != nil || string(got.Data) != "preview" || got.ContentType != "image/jpeg" {
				t.Fatalf("RenderEpisodePreview() = %+v, %v", got, err)
			}
		})
	}
}

func TestGeneratePageVariantsSendsThePageAndItsWidths(t *testing.T) {
	var got *publiraimagev1.GeneratePageVariantsRequest
	url := newVariantService(t, variantsStub{page: func(req *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
		got = req
		return &publiraimagev1.GeneratePageVariantsResponse{Variants: []*publiraimagev1.ImageVariant{
			{Image: []byte("small"), ContentType: "image/png", Width: 480, Height: 720},
			{Image: []byte("whole"), ContentType: "image/png", Width: 800, Height: 1200},
		}}, nil
	}})

	variants, err := NewClient(url, 1, 1<<20).GeneratePageVariants(t.Context(), []byte("page"), "image/png", []int{480, 960})
	if err != nil {
		t.Fatalf("GeneratePageVariants: %v", err)
	}
	want := &publiraimagev1.GeneratePageVariantsRequest{Image: []byte("page"), ContentType: "image/png", Widths: []uint32{480, 960}, WithMaster: true}
	if !proto.Equal(got, want) {
		t.Fatalf("request = %v, want %v", got, want)
	}
	if len(variants) != 2 || string(variants[0].Data) != "small" || variants[1].Width != 800 || variants[1].Height != 1200 || variants[1].ContentType != "image/png" {
		t.Fatalf("variants = %+v", variants)
	}
}

func TestGeneratePageVariantsRefusesAnAnswerThatCannotBeStored(t *testing.T) {
	whole := &publiraimagev1.ImageVariant{Image: []byte("whole"), ContentType: "image/jpeg", Width: 8, Height: 12}
	for name, variants := range map[string][]*publiraimagev1.ImageVariant{
		"no variant":           nil,
		"an empty variant":     {whole, {ContentType: "image/jpeg", Width: 8, Height: 12}},
		"another format":       {{Image: []byte("whole"), ContentType: "image/webp", Width: 8, Height: 12}},
		"a variant of no size": {{Image: []byte("whole"), ContentType: "image/jpeg", Width: 8}},
	} {
		t.Run(name, func(t *testing.T) {
			url := newVariantService(t, variantsStub{page: func(*publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
				return &publiraimagev1.GeneratePageVariantsResponse{Variants: variants}, nil
			}})
			_, err := NewClient(url, 1, 1<<20).GeneratePageVariants(t.Context(), []byte("page"), "", nil)
			if err == nil || errors.Is(err, ErrRefused) || errors.Is(err, ErrNotStarted) {
				t.Fatalf("error = %v, want a failure of the service", err)
			}
		})
	}
}

func TestVariantsShareTheMasterTheyWereMadeOf(t *testing.T) {
	part := &publiraimagev1.CropRect{X: 10, Y: 20, Width: 90, Height: 80}
	master := &publiraimagev1.ImageMaster{Image: []byte("master"), ContentType: "image/jxl", Width: 100, Height: 100}
	variant := func(part *publiraimagev1.CropRect) *publiraimagev1.ImageVariant {
		return &publiraimagev1.ImageVariant{Image: []byte("variant"), ContentType: "image/jpeg", Width: 45, Height: 40, Part: part}
	}
	plan := imageproc.Plan{Shapes: []imageproc.Shape{{ContentType: "image/jpeg"}, {ContentType: "image/jpeg"}}}
	for _, tc := range []struct {
		name   string
		answer *publiraimagev1.CropImageResponse
		ok     bool
	}{
		{"a master", &publiraimagev1.CropImageResponse{Variants: []*publiraimagev1.ImageVariant{variant(part), variant(part)}, Master: master}, true},
		{"an empty master", &publiraimagev1.CropImageResponse{Variants: []*publiraimagev1.ImageVariant{variant(part), variant(part)}, Master: &publiraimagev1.ImageMaster{ContentType: "image/jxl", Width: 100, Height: 100}}, false},
		{"a master in another format", &publiraimagev1.CropImageResponse{Variants: []*publiraimagev1.ImageVariant{variant(part), variant(part)}, Master: &publiraimagev1.ImageMaster{Image: []byte("master"), ContentType: "image/heic", Width: 100, Height: 100}}, false},
		{"a variant of no part", &publiraimagev1.CropImageResponse{Variants: []*publiraimagev1.ImageVariant{variant(part), variant(nil)}, Master: master}, false},
		{"a part past the master", &publiraimagev1.CropImageResponse{Variants: []*publiraimagev1.ImageVariant{variant(part), variant(&publiraimagev1.CropRect{X: 11, Width: 90, Height: 80})}, Master: master}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			url := newVariantService(t, variantsStub{crop: func(req *publiraimagev1.CropImageRequest) (*publiraimagev1.CropImageResponse, error) {
				if !req.GetWithMaster() {
					t.Error("the request asks for no master")
				}
				return tc.answer, nil
			}})
			variants, err := NewClient(url, 1, 1<<20).Crop(t.Context(), []byte("upload"), "image/png", plan, true)
			if !tc.ok {
				if err == nil || errors.Is(err, ErrRefused) {
					t.Fatalf("error = %v, want a failure of the service", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("Crop: %v", err)
			}
			got := variants[0]
			if got.Master == nil || string(got.Master.Data) != "master" || got.Master.Extension != ".jxl" || variants[1].Master != got.Master {
				t.Fatalf("masters = %+v and %+v, want the one of the answer", got.Master, variants[1].Master)
			}
			if want := (imageproc.CropRect{X: 10, Y: 20, Width: 90, Height: 80}); got.Part != want {
				t.Fatalf("part = %+v, want %+v", got.Part, want)
			}
		})
	}
}

// An answer as large as the service may make one is read.
func TestUploaderReadsTheLargestAnswer(t *testing.T) {
	url := newVariantService(t, variantsStub{page: func(*publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
		return &publiraimagev1.GeneratePageVariantsResponse{
			Variants: []*publiraimagev1.ImageVariant{{Image: make([]byte, MaxVariantsBytes), ContentType: "image/png", Width: 8, Height: 12, Part: &publiraimagev1.CropRect{Width: 8, Height: 12}}},
			Master:   &publiraimagev1.ImageMaster{Image: make([]byte, MaxMasterBytes), ContentType: "image/png", Width: 8, Height: 12},
		}, nil
	}})
	if _, err := NewUploader(url, 1, 1).GeneratePageVariants(t.Context(), []byte("page"), "image/png", nil); err != nil {
		t.Fatalf("GeneratePageVariants: %v", err)
	}
}

// An address nothing listens on worked on no image, and a connection that ends
// under a request may have.
func TestConvertTellsAServiceItCannotReachFromOneItLost(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic(http.ErrAbortHandler)
	}))
	client := NewClient(server.URL, 1, 1<<20)
	if _, err := client.Convert(t.Context(), Request{Format: FormatWebP}); err == nil || errors.Is(err, ErrNotStarted) {
		t.Fatalf("a lost connection: error = %v, want none that wraps ErrNotStarted", err)
	}
	server.Close()
	if _, err := client.Convert(t.Context(), Request{Format: FormatWebP}); !errors.Is(err, ErrNotStarted) {
		t.Fatalf("an address nothing listens on: error = %v, want ErrNotStarted", err)
	}
}

func TestConvertCarriesTheTraceContext(t *testing.T) {
	previousProvider, previousPropagator := otel.GetTracerProvider(), otel.GetTextMapPropagator()
	t.Cleanup(func() {
		otel.SetTracerProvider(previousProvider)
		otel.SetTextMapPropagator(previousPropagator)
	})
	provider := sdktrace.NewTracerProvider()
	otel.SetTracerProvider(provider)
	otel.SetTextMapPropagator(propagation.TraceContext{})

	var traceparent string
	url := newService(t, func(*publiraimagev1.ConvertImageRequest) (*publiraimagev1.ConvertImageResponse, error) {
		return &publiraimagev1.ConvertImageResponse{Image: []byte("rendition"), ContentType: "image/webp"}, nil
	}, func(header http.Header) { traceparent = header.Get("traceparent") })

	ctx, span := provider.Tracer("test").Start(t.Context(), "image request")
	defer span.End()
	if _, err := NewClient(url, 1, 1<<20).Convert(ctx, Request{Format: FormatWebP}); err != nil {
		t.Fatalf("Convert: %v", err)
	}
	if want := span.SpanContext().TraceID().String(); !strings.Contains(traceparent, want) {
		t.Fatalf("traceparent = %q, want it to carry trace %s", traceparent, want)
	}
}

func TestURLFromEnv(t *testing.T) {
	for _, tc := range []struct {
		value, want string
		refused     bool
	}{
		{value: "", want: ""},
		{value: "  ", want: ""},
		{value: "http://image-processor:8090", want: "http://image-processor:8090"},
		{value: " https://images.internal/ ", want: "https://images.internal/"},
		{value: "image-processor:8090", refused: true},
		{value: "tcp://image-processor:8090", refused: true},
		{value: "http://", refused: true},
		{value: "http://:8090", refused: true},
		{value: "http://user:secret@image-processor:8090", refused: true},
		{value: "http://image-processor:8090?x=1", refused: true},
		{value: "http://image-processor:8090#x", refused: true},
	} {
		t.Run(tc.value, func(t *testing.T) {
			t.Setenv(URLEnv, tc.value)
			got, err := URLFromEnv()
			if tc.refused {
				if err == nil || !strings.Contains(err.Error(), URLEnv+" ") {
					t.Fatalf("error = %v, want one that names the variable", err)
				}
				if strings.Contains(err.Error(), "secret") {
					t.Fatalf("error = %v repeats the credentials", err)
				}
				return
			}
			if err != nil || got != tc.want {
				t.Fatalf("URLFromEnv() = %q, %v, want %q", got, err, tc.want)
			}
		})
	}
}

func TestInspectReadsTheFormatAndTheSize(t *testing.T) {
	for _, tc := range []struct {
		name   string
		answer *publiraimagev1.InspectImageResponse
		err    error
		want   error
	}{
		{name: "read", answer: &publiraimagev1.InspectImageResponse{ContentType: "image/webp", Width: 640, Height: 480}},
		{name: "refused", err: rpcerrors.NewErrorInfoError(connect.CodeInvalidArgument, errors.New("refused"), "MALFORMED_IMAGE"), want: ErrRefused},
		{name: "answered without a size", answer: &publiraimagev1.InspectImageResponse{ContentType: "image/webp"}},
		{name: "answered without a format", answer: &publiraimagev1.InspectImageResponse{Width: 640, Height: 480}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			url := newVariantService(t, variantsStub{inspect: func(req *publiraimagev1.InspectImageRequest) (*publiraimagev1.InspectImageResponse, error) {
				if string(req.GetImage()) != "upload" || req.GetContentType() != "image/png" {
					t.Errorf("request = %v", req)
				}
				return tc.answer, tc.err
			}})
			got, err := NewClient(url, 1, 1<<20).Inspect(t.Context(), []byte("upload"), "image/png")
			if tc.name != "read" {
				if err == nil || tc.want != nil && !errors.Is(err, tc.want) {
					t.Fatalf("error = %v, want %v", err, tc.want)
				}
				return
			}
			if want := (imageproc.Header{ContentType: "image/webp", Width: 640, Height: 480}); err != nil || got != want {
				t.Fatalf("Inspect() = %+v, %v, want %+v", got, err, want)
			}
		})
	}
}

func TestCropSendsThePlan(t *testing.T) {
	plan := imageproc.Plan{
		Crop: &imageproc.CropRect{X: 1, Y: 2, Width: 300, Height: 400},
		Shapes: []imageproc.Shape{
			{ContentType: "image/jpeg", AspectWidth: 3, AspectHeight: 4, MaxWidth: 60},
			{ContentType: "image/png", MaxWidth: 50, MaxHeight: 50},
		},
	}
	want := &publiraimagev1.CropImageRequest{
		Image:       []byte("upload"),
		ContentType: "image/png",
		Crop:        &publiraimagev1.CropRect{X: 1, Y: 2, Width: 300, Height: 400},
		Shapes: []*publiraimagev1.VariantShape{
			{AspectWidth: 3, AspectHeight: 4, MaxWidth: 60, Format: publiraimagev1.VariantFormat_VARIANT_FORMAT_JPEG},
			{MaxWidth: 50, MaxHeight: 50, Format: publiraimagev1.VariantFormat_VARIANT_FORMAT_PNG},
		},
	}
	photo := &publiraimagev1.ImageVariant{Image: []byte("photo"), ContentType: "image/jpeg", Width: 60, Height: 80}
	logo := &publiraimagev1.ImageVariant{Image: []byte("logo"), ContentType: "image/png", Width: 38, Height: 50}
	for _, tc := range []struct {
		name   string
		answer []*publiraimagev1.ImageVariant
		ok     bool
	}{
		{"one for each shape", []*publiraimagev1.ImageVariant{photo, logo}, true},
		{"one short", []*publiraimagev1.ImageVariant{photo}, false},
		{"in another order", []*publiraimagev1.ImageVariant{logo, photo}, false},
		{"none", nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			url := newVariantService(t, variantsStub{crop: func(req *publiraimagev1.CropImageRequest) (*publiraimagev1.CropImageResponse, error) {
				if !proto.Equal(req, want) {
					t.Errorf("request = %v, want %v", req, want)
				}
				return &publiraimagev1.CropImageResponse{Variants: tc.answer}, nil
			}})
			variants, err := NewClient(url, 1, 1<<20).Crop(t.Context(), []byte("upload"), "image/png", plan, false)
			if (err == nil) != tc.ok {
				t.Fatalf("Crop() = %+v, %v", variants, err)
			}
			if tc.ok && (string(variants[0].Data) != "photo" || variants[1].Width != 38 || variants[1].Height != 50) {
				t.Fatalf("variants = %+v", variants)
			}
		})
	}
}
