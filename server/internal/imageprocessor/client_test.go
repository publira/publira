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
}

func (s variantsStub) RenderEpisodePreview(_ context.Context, req *publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error) {
	return s.preview(req)
}

func newPreviewService(t *testing.T, preview func(*publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error)) string {
	t.Helper()
	rpc := connect.NewServer()
	publiraimagev1connect.RegisterImageVariantServiceHandler(rpc, variantsStub{preview: preview})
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
		{"past a limit", connect.NewError(connect.CodeResourceExhausted, "too large"), ErrRefused},
		{"animated", refused(connect.CodeInvalidArgument, "ANIMATED_IMAGE"), ErrAnimated},
		{"a request that makes no sense", connect.NewError(connect.CodeInvalidArgument, "quality"), nil},
		{"overloaded", refused(connect.CodeUnavailable, "OVERLOADED"), nil},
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
			for _, sentinel := range []error{ErrRefused, ErrAnimated} {
				if got, want := errors.Is(err, sentinel), sentinel == tc.want; got != want {
					t.Errorf("errors.Is(%v, %v) = %v, want %v", err, sentinel, got, want)
				}
			}
			if connect.CodeOf(err) != connect.CodeOf(tc.err) {
				t.Errorf("code = %v, want %v", connect.CodeOf(err), connect.CodeOf(tc.err))
			}
		})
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
			url := newPreviewService(t, func(req *publiraimagev1.RenderEpisodePreviewRequest) (*publiraimagev1.RenderEpisodePreviewResponse, error) {
				if got := string(req.GetImage()); got != "page" {
					t.Errorf("page = %q", got)
				}
				return &publiraimagev1.RenderEpisodePreviewResponse{Preview: tc.preview}, tc.err
			})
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
