// Package imageprocessor provides the Go client for the image processing
// service, which image-server/ builds.
package imageprocessor

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"connectrpc.com/connect/v2/connectproto"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
	publiraimagev1connect "github.com/publira/publira/server/internal/proto/gen/publira/image/v1/publiraimagev1connect"
	"github.com/publira/publira/server/internal/tracing"
)

// URLEnv names the variable that holds the service's address.
const URLEnv = "PUBLIRA_IMAGE_PROCESSOR_URL"

const (
	// dialTimeout is short because the service is on the caller's own network,
	// and a reader waits for the image while an address that answers nothing is
	// tried.
	dialTimeout = 3 * time.Second
	// messageOverheadBytes is what an answer may hold beside its rendition.
	messageOverheadBytes = 1 << 10
)

var (
	// ErrAnimated is an original the service does not convert because it is an
	// animation, which is delivered as it is stored.
	ErrAnimated = errors.New("the image is animated")
	// ErrRefused is an original the service cannot convert: malformed, in a
	// format or with a feature it does not take, or past one of its limits.
	// The same request gets the same answer again.
	ErrRefused = errors.New("the image was refused")
)

// Format is what an image is converted into.
type Format int

const (
	FormatWebP Format = iota + 1
	FormatAVIF
)

// Request is an original as it is stored, and the rendition to make of it.
type Request struct {
	Original    []byte
	ContentType string
	Format      Format
	// Width and Height are the box the original is scaled down to, zero for a
	// side left unbounded.
	Width, Height int
	// Quality is from 1 to 100, or zero for the default of the format.
	Quality int
}

type Rendition struct {
	Data        []byte
	ContentType string
}

type Client struct {
	converter publiraimagev1connect.ImageConverterServiceClient
	variants  publiraimagev1connect.ImageVariantServiceClient
}

// URLFromEnv reads the address of the service, which is empty when the
// variable is unset.
func URLFromEnv() (string, error) {
	raw := strings.TrimSpace(os.Getenv(URLEnv))
	if raw == "" {
		return "", nil
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" ||
		parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", fmt.Errorf("%s must be an absolute http or https URL without credentials, a query, or a fragment", URLEnv)
	}
	return raw, nil
}

// NewClient answers a client of the service at baseURL that keeps a connection
// open for each of connections requests at once and reads no rendition larger
// than maxRendition bytes.
func NewClient(baseURL string, connections, maxRendition int) *Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.DialContext = (&net.Dialer{Timeout: dialTimeout, KeepAlive: 30 * time.Second}).DialContext
	transport.MaxIdleConnsPerHost = connections
	client := connect.NewClient(connecthttp.NewTransport(
		&http.Client{Transport: tracing.Transport(transport)},
		strings.TrimRight(baseURL, "/"),
		connecthttp.WithReadMaxBytes(maxRendition+messageOverheadBytes),
	))
	return &Client{
		converter: publiraimagev1connect.NewImageConverterServiceClient(client),
		variants:  publiraimagev1connect.NewImageVariantServiceClient(client),
	}
}

// Convert asks the service for the rendition input names. The error wraps
// [ErrAnimated] or [ErrRefused] when the image is why there is none; any other
// error says nothing about the image. The request takes as long as ctx lets it.
func (c *Client) Convert(ctx context.Context, input Request) (Rendition, error) {
	response, err := c.converter.ConvertImage(ctx, &publiraimagev1.ConvertImageRequest{
		Original:    input.Original,
		ContentType: input.ContentType,
		Format:      input.Format.proto(),
		Width:       uint32(input.Width),
		Height:      uint32(input.Height),
		Quality:     uint32(input.Quality),
	})
	if err != nil {
		return Rendition{}, classify(err)
	}
	return renditionOf(response)
}

// RenderEpisodePreview asks the service for the preview of page, a stored page
// of an episode. Its errors are those of [Client.Convert].
func (c *Client) RenderEpisodePreview(ctx context.Context, page []byte) (Rendition, error) {
	response, err := c.variants.RenderEpisodePreview(ctx, &publiraimagev1.RenderEpisodePreviewRequest{Image: page})
	if err != nil {
		return Rendition{}, classify(err)
	}
	return renditionOf(response.GetPreview())
}

func renditionOf(answer interface {
	GetImage() []byte
	GetContentType() string
}) (Rendition, error) {
	if len(answer.GetImage()) == 0 || answer.GetContentType() == "" {
		return Rendition{}, errors.New("the image processing service answered without an image")
	}
	return Rendition{Data: answer.GetImage(), ContentType: answer.GetContentType()}, nil
}

func (f Format) proto() publiraimagev1.OutputFormat {
	switch f {
	case FormatWebP:
		return publiraimagev1.OutputFormat_OUTPUT_FORMAT_WEBP
	case FormatAVIF:
		return publiraimagev1.OutputFormat_OUTPUT_FORMAT_AVIF
	default:
		return publiraimagev1.OutputFormat_OUTPUT_FORMAT_UNSPECIFIED
	}
}

// classify marks the errors the contract in proto/publira/image/v1 lays on the
// image. An invalid_argument without a reason is a request that makes no
// sense, whatever image it carries.
func classify(err error) error {
	switch connect.CodeOf(err) {
	case connect.CodeResourceExhausted:
		return fmt.Errorf("%w: %w", ErrRefused, err)
	case connect.CodeInvalidArgument:
		switch reasonOf(err) {
		case "ANIMATED_IMAGE":
			return fmt.Errorf("%w: %w", ErrAnimated, err)
		case "UNSUPPORTED_FORMAT", "UNSUPPORTED_CONVERSION", "UNSUPPORTED_FEATURE", "MALFORMED_IMAGE":
			return fmt.Errorf("%w: %w", ErrRefused, err)
		}
	}
	return err
}

func reasonOf(err error) string {
	var connectErr *connect.Error
	if !errors.As(err, &connectErr) {
		return ""
	}
	for _, detail := range connectErr.Details() {
		value, err := connectproto.UnmarshalErrorDetail(detail)
		if err != nil {
			continue
		}
		if info, ok := value.(*errdetails.ErrorInfo); ok {
			return info.GetReason()
		}
	}
	return ""
}
