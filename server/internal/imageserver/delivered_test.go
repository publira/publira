package imageserver

import (
	"bytes"
	"encoding/json"
	"image"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/google/uuid"
	"golang.org/x/image/webp"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// fixturesDir holds originals and the renditions made of them, which the tests
// of crates/image-codec compare its own conversions to and those here what the
// service delivers.
const fixturesDir = "../../../crates/image-codec/fixtures"

// delivery is one row of conversions.json.
type delivery struct {
	Original    string `json:"original"`
	ContentType string `json:"contentType"`
	Format      string `json:"format"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	Quality     int    `json:"quality"`
	Delivered   string `json:"delivered"`
	Size        [2]int `json:"size"`
	// Accept is the one that names Format when it is empty.
	Accept string `json:"-"`
}

func readDeliveries(t *testing.T) []delivery {
	t.Helper()
	var deliveries []delivery
	if err := json.Unmarshal(readFixture(t, "conversions.json"), &deliveries); err != nil {
		t.Fatal(err)
	}
	return deliveries
}

func readFixture(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(fixturesDir, name))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

// deliver converts an original as delivery does, through the handler, which
// converts through the service at processorURL when it is given.
func deliver(t *testing.T, d delivery, processorURL string) *httptest.ResponseRecorder {
	t.Helper()
	tenantID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	mediaID := uuid.MustParse("55555555-5555-5555-5555-555555555555")
	srv := newTestServerWithProcessor(t,
		stubResolver{tenant: dbmodels.Tenant{ID: tenantID, Domain: "example.test"}},
		stubFactory{q: stubTenantQueries{
			creator: dbmodels.GetCreatorImageByIDForTenantRow{
				ObjectKey:   d.Original,
				ContentType: d.ContentType,
			},
			creatorKey: dbmodels.GetCreatorImageByIDForTenantParams{ID: mediaID, TenantID: tenantID},
		}},
		&countingStore{objects: map[string]storedObject{
			d.Original: {data: readFixture(t, "originals/"+d.Original), contentType: d.ContentType},
		}},
		nil,
		processorURL,
	)
	query := url.Values{}
	for name, value := range map[string]int{"w": d.Width, "h": d.Height, "q": d.Quality} {
		if value != 0 {
			query.Set(name, strconv.Itoa(value))
		}
	}
	accept := d.Accept
	if accept == "" {
		accept = formatWebP
		if d.Format == formatAVIF {
			accept = formatAVIF
		}
	}
	rec := getImageAccepting(srv, "/images/creators/"+mediaID.String()+"?"+query.Encode(), accept)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != d.Format {
		t.Fatalf("Content-Type = %q, want %q", got, d.Format)
	}
	return rec
}

func decodeWebP(t *testing.T, data []byte) image.Image {
	t.Helper()
	img, err := webp.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatalf("decode the rendition: %v", err)
	}
	return img
}

// meanDifference is how far apart two images of one size are, per channel, of
// 255, with their transparency applied.
func meanDifference(a, b image.Image) float64 {
	var total float64
	bounds := a.Bounds()
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			ar, ag, ab, _ := a.At(x, y).RGBA()
			br, bg, bb, _ := b.At(x, y).RGBA()
			for _, pair := range [][2]uint32{{ar, br}, {ag, bg}, {ab, bb}} {
				total += float64(max(pair[0], pair[1])-min(pair[0], pair[1])) / 257
			}
		}
	}
	return total / float64(bounds.Dx()*bounds.Dy()*3)
}
