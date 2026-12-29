package main

import (
	"bytes"
	"compress/zlib"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"image"
	"image/draw"
	"image/png"
	"io"
	"math/rand/v2"
	"net/http"
	"os"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/imageprocessor/imageprocessortest"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/proto/gen/publira/v1/publirav1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// imagePipeline is `publira server` with everything an image goes through
// between the member of staff who uploads it and the reader who is shown it: the
// image processing service, an object store, and PostgreSQL.
type imagePipeline struct {
	base   string
	pg     *testutil.PostgresEnv
	tenant testutil.Tenant
	series testutil.Series
	staff  string
	pages  publiraadminv1connect.AdminSeriesServiceClient
	reader publirav1connect.CatalogServiceClient
}

func startImagePipeline(t *testing.T, processorURL string) *imagePipeline {
	t.Helper()
	bucket := testutil.StartRustFS(t)
	bucket.CreateBucket(t)
	pg := testutil.StartIsolatedPostgres(t)
	bucket.SavePlatformStorage(t, pg.DB, bucket.Bucket)
	tenant := pg.SeedTenant(t, "TENANTA", "tenant-a.example.com", "Tenant A")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "TAUSER01", "admin@tenant-a.example.com", "Admin")

	env := bucket.DeploymentEnv()
	env["PUBLIRA_IMAGE_PROCESSOR_URL"] = processorURL
	base := startServer(t, pg, env)
	tokens := auth.NewTokenManager([]byte(testutil.DeploymentSecrets()["PUBLIRA_AUTH_JWT_SECRET"]))
	staff, _, err := tokens.Issue(admin.PublicID, auth.AudienceAdmin, tenant.ID.String(), admin.Role, admin.CredentialsVersion, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	client := connect.NewClient(connecthttp.NewTransport(http.DefaultClient, base+"/rpc"))
	return &imagePipeline{
		base:   base,
		pg:     pg,
		tenant: tenant,
		series: pg.SeedSeries(t, tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Series", Published: true}),
		staff:  staff,
		pages:  publiraadminv1connect.NewAdminSeriesServiceClient(client),
		reader: publirav1connect.NewCatalogServiceClient(client),
	}
}

// upload adds data as the one page of a new free episode, and answers the episode.
func (p *imagePipeline) upload(t *testing.T, episodeID, contentType string, data []byte) (testutil.Episode, error) {
	t.Helper()
	episode := p.pg.SeedEpisode(t, p.tenant.ID, p.series.ID, testutil.EpisodeSeed{
		PublicID: episodeID, Title: "Episode", Status: testutil.EpisodeStatusPublished,
	})
	_, err := p.pages.UploadEpisodeImages(testutil.WithBearer(t.Context(), p.staff), &publiraadminv1.UploadEpisodeImagesRequest{
		Tenant:    &publiratypesv1.TenantContext{TenantId: p.tenant.ID.String()},
		SeriesId:  p.series.ID.String(),
		EpisodeId: episode.ID.String(),
		Images:    []*publiraadminv1.EpisodeImageUpload{{ContentType: contentType, Data: data}},
	})
	return episode, err
}

// master is the format the page of episode is kept in beside its renditions,
// empty when it is not kept.
func (p *imagePipeline) master(t *testing.T, episode testutil.Episode) string {
	t.Helper()
	var contentType string
	if err := p.pg.DB.QueryRowContext(t.Context(), `
		SELECT DISTINCT COALESCE(v.master_content_type, '') FROM episode_image_variants v
		JOIN episode_images i ON i.id = v.episode_image_id WHERE i.episode_id = $1
	`, episode.ID).Scan(&contentType); err != nil {
		t.Fatalf("read the stored page: %v", err)
	}
	return contentType
}

// pageURL is the address the public API hands a reader for the page of episode.
func (p *imagePipeline) pageURL(t *testing.T, episode testutil.Episode) string {
	t.Helper()
	detail, err := p.reader.GetEpisodeDetail(t.Context(), &publirav1.GetEpisodeDetailRequest{
		Tenant: &publiratypesv1.TenantContext{TenantId: p.tenant.ID.String()}, PublicId: episode.PublicID,
	})
	if err != nil {
		t.Fatalf("GetEpisodeDetail: %v", err)
	}
	if len(detail.Images) != 1 {
		t.Fatalf("the episode has %d pages, want 1", len(detail.Images))
	}
	return detail.Images[0].ImageUrl
}

// deliver asks for the image at pageURL as a client that decodes AVIF does, and
// answers it decrypted, with its content type.
func (p *imagePipeline) deliver(t *testing.T, pageURL, query string) (string, []byte) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, p.base+pageURL+query, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = p.tenant.Domain
	req.Header.Set("Accept", "image/avif,*/*;q=0.8")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET %s: %v", pageURL, err)
	}
	defer res.Body.Close() //nolint:errcheck
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatalf("GET %s: %v", pageURL, err)
	}
	if res.StatusCode != http.StatusOK || res.Header.Get("Cache-Control") == "no-store" {
		t.Fatalf("GET %s: status = %d, Cache-Control = %q", pageURL, res.StatusCode, res.Header.Get("Cache-Control"))
	}
	token := req.URL.Query().Get(auth.MediaTokenQueryParam)
	return res.Header.Get("X-Publira-Image-Content-Type"), decryptPage(body, token, res.Header.Get("X-Publira-Image-Key-Id"))
}

// decryptPage is what the viewer does with a page (packages/comic-viewer).
func decryptPage(data []byte, token, keyID string) []byte {
	sum := func(key []byte, message string) []byte {
		mac := hmac.New(sha256.New, key)
		_, _ = io.WriteString(mac, message)
		return mac.Sum(nil)
	}
	key := sum([]byte(token), "publira:image:xor-hmac-sha256:v1\x00"+auth.FreeEpisodeMediaSubject+"\x00"+keyID)
	plain := slices.Clone(data)
	for start := 0; start < len(plain); start += sha256.Size {
		stream := sum(key, string(binary.BigEndian.AppendUint64(nil, uint64(start/sha256.Size))))
		for i := start; i < min(start+sha256.Size, len(plain)); i++ {
			plain[i] ^= stream[i-start]
		}
	}
	return plain
}

// picture is an image with what says how its samples are read.
type picture struct {
	image.Image
	// depth is of a channel, in bits.
	depth int
	// codePoints name its color space, empty when nothing does.
	codePoints []byte
	hasProfile bool
}

func readPicture(t *testing.T, data []byte) picture {
	t.Helper()
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatalf("decode a PNG: %v", err)
	}
	read := picture{Image: img}
	const signature, frame = 8, 12
	for rest := data[signature:]; len(rest) >= frame; {
		length := binary.BigEndian.Uint32(rest)
		content := rest[8 : 8+length]
		switch string(rest[4:8]) {
		case "IHDR":
			read.depth = int(content[8])
		case "sBIT":
			// The samples of a depth between 8 and 16 bits are stored in 16.
			read.depth = int(content[0])
		case "cICP":
			read.codePoints = content
		case "iCCP":
			read.hasProfile = true
		}
		rest = rest[frame+length:]
	}
	return read
}

func imageFixture(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile("../../../crates/image-codec/fixtures/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

// meanDifferences are how far the colours of two images of one size are apart,
// with their transparency applied, and how far their transparency is, both of the
// whole range.
func meanDifferences(t *testing.T, got, want image.Image) (colours, alpha float64) {
	t.Helper()
	if got.Bounds() != want.Bounds() {
		t.Fatalf("bounds = %v, want %v", got.Bounds(), want.Bounds())
	}
	apart := func(a, b uint32) float64 { return float64(max(a, b)-min(a, b)) / 0xffff }
	bounds := got.Bounds()
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			gr, gg, gb, ga := got.At(x, y).RGBA()
			wr, wg, wb, wa := want.At(x, y).RGBA()
			colours += (apart(gr, wr) + apart(gg, wg) + apart(gb, wb)) / 3
			alpha += apart(ga, wa)
		}
	}
	pixels := float64(bounds.Dx() * bounds.Dy())
	return colours / pixels, alpha / pixels
}

// opaque is img as an image without transparency shows it, over black.
func opaque(img image.Image) image.Image {
	flat := image.NewRGBA64(img.Bounds())
	draw.Draw(flat, flat.Bounds(), image.Black, image.Point{}, draw.Src)
	draw.Draw(flat, flat.Bounds(), img, img.Bounds().Min, draw.Over)
	return flat
}

// The primaries, the transfer function, the matrix, and the range a PNG names
// its color space by.
var (
	displayP3 = []byte{12, 13, 0, 1}
	hlg       = []byte{9, 18, 0, 1}
	pq        = []byte{9, 16, 0, 1}
	srgb      = []byte{1, 13, 0, 1}
)

// A page in HDR or a wide gamut reaches a reader whose screen shows HDR with its
// depth, its color space, its range, and its transparency, and every other
// reader in sRGB, as other implementations render it.
func TestDBImageProcessorDeliversAnHDRPageInHDRAndInSDR(t *testing.T) {
	t.Parallel()
	pipeline := startImagePipeline(t, imageprocessortest.Start(t))
	for i, tc := range []struct {
		upload, contentType string
		// master is the format the upload is kept in.
		master string
		// hdr and sdr are the two renditions of the upload, made without the
		// code of this repository.
		hdr, sdr   string
		depth      int
		codePoints []byte
		// tolerance is how far the colours of the HDR rendition may be from hdr on
		// average, of the whole range: it is encoded with loss, some of the
		// uploads are, and a gain map is stored at a lower resolution.
		tolerance float64
	}{
		// Its color space is that of a profile, which no code points name.
		{"originals/display-p3.png", "image/png", "image/jxl", "originals/display-p3.png", "hdr/renditions-1/display-p3.png", 8, nil, 0.015},
		{"hdr/p3-12bit.png", "image/png", "image/jxl", "hdr/p3-12bit.png", "hdr/renditions-1/p3-12bit.png", 12, displayP3, 0.015},
		{"hdr/p3-12bit.avif", "image/avif", "image/jxl", "hdr/p3-12bit.png", "hdr/renditions-1/p3-12bit.png", 12, displayP3, 0.015},
		{"hdr/hlg-10bit.avif", "image/avif", "image/jxl", "hdr/hlg-10bit.png", "hdr/renditions-1/hlg-10bit.png", 10, hlg, 0.015},
		{"hdr/pq-10bit.heic", "image/heic", "image/avif", "hdr/pq-10bit.png", "hdr/renditions-1/pq-10bit.png", 10, pq, 0.015},
		{"hdr/pq-10bit.jxl", "image/jxl", "image/jxl", "hdr/pq-10bit.png", "hdr/renditions-1/pq-10bit.png", 10, pq, 0.02},
		{"hdr/pq-10bit.png", "image/png", "image/avif", "hdr/pq-10bit.png", "hdr/renditions-1/pq-10bit.png", 10, pq, 0.015},
		// An AVIF holds 12 of the 16 bits.
		{"hdr/pq-16bit.png", "image/png", "image/png", "hdr/pq-16bit.png", "hdr/renditions-1/pq-16bit.png", 12, pq, 0.015},
		{"hdr/gain-map.jpg", "image/jpeg", "image/jxl", "hdr/renditions-1/gain-map-pq.png", "hdr/renditions-1/gain-map.png", 10, pq, 0.02},
		{"hdr/gain-map-mono.jpg", "image/jpeg", "image/jxl", "hdr/renditions-1/gain-map-mono-pq.png", "hdr/renditions-1/gain-map-mono.png", 10, pq, 0.02},
		{"hdr/gain-map-whole.jpg", "image/jpeg", "image/jxl", "hdr/renditions-1/gain-map-whole-pq.png", "hdr/renditions-1/gain-map-whole.png", 10, pq, 0.02},
	} {
		t.Run(tc.upload, func(t *testing.T) {
			episode, err := pipeline.upload(t, fmt.Sprintf("HDRPAGE%05d", i), tc.contentType, imageFixture(t, tc.upload))
			if err != nil {
				t.Fatalf("UploadEpisodeImages: %v", err)
			}
			if master := pipeline.master(t, episode); master != tc.master {
				t.Errorf("the master is in %q, want %q", master, tc.master)
			}

			pageURL := pipeline.pageURL(t, episode)
			contentType, delivered := pipeline.deliver(t, pageURL, "&hdr=1")
			if contentType != "image/avif" {
				t.Fatalf("the HDR rendition is in %q, want an AVIF", contentType)
			}
			got, want := readPicture(t, imageprocessortest.PNG(t, contentType, delivered)), readPicture(t, imageFixture(t, tc.hdr))
			if got.depth != tc.depth || !bytes.Equal(got.codePoints, tc.codePoints) || got.hasProfile != want.hasProfile {
				t.Errorf("the HDR rendition has %d bits in %v (with a profile: %t), want %d in %v (%t)", got.depth, got.codePoints, got.hasProfile, tc.depth, tc.codePoints, want.hasProfile)
			}
			colours, alpha := meanDifferences(t, got, want)
			t.Logf("HDR rendition: colours are off by %.4f, transparency by %.4f", colours, alpha)
			if colours > tc.tolerance || alpha > 0.01 {
				t.Errorf("the HDR rendition is off by %.4f, and its transparency by %.4f, want at most %.4f and 0.01", colours, alpha, tc.tolerance)
			}

			// A page uploaded as a PNG is delivered as one, without loss, and any
			// other as an AVIF made of a JPEG, which has no transparency.
			wantType, wantImage, wantCodePoints, tolerance := "image/avif", opaque(readPicture(t, imageFixture(t, tc.sdr))), srgb, 0.02
			if tc.contentType == "image/png" {
				wantType, wantImage, wantCodePoints, tolerance = "image/png", readPicture(t, imageFixture(t, tc.sdr)), nil, 1.0/255
			}
			contentType, delivered = pipeline.deliver(t, pageURL, "")
			if contentType != wantType {
				t.Fatalf("the SDR rendition is in %q, want %q", contentType, wantType)
			}
			got = readPicture(t, imageprocessortest.PNG(t, contentType, delivered))
			if got.depth != 8 || !bytes.Equal(got.codePoints, wantCodePoints) || got.hasProfile {
				t.Errorf("the SDR rendition has %d bits in %v (with a profile: %t), want 8 in sRGB", got.depth, got.codePoints, got.hasProfile)
			}
			colours, alpha = meanDifferences(t, got, wantImage)
			t.Logf("SDR rendition: colours are off by %.4f, transparency by %.4f", colours, alpha)
			if colours > tolerance || alpha > 1.0/255 {
				t.Errorf("the SDR rendition is off by %.4f, and its transparency by %.4f, want at most %.4f and 1/255", colours, alpha, tolerance)
			}
		})
	}
}

// A page with nothing beyond sRGB has no HDR rendition, and one whose gain map is
// lost is the SDR image the map belonged to, in the wide gamut that image has.
func TestDBImageProcessorDeliversAPageWithoutHDRInSDR(t *testing.T) {
	t.Parallel()
	pipeline := startImagePipeline(t, imageprocessortest.Start(t))
	gainMap := imageFixture(t, "hdr/gain-map.jpg")
	// The gain map is a JPEG of its own behind the image.
	withoutMap := gainMap[:bytes.LastIndex(gainMap, []byte{0xff, 0xd8, 0xff})]
	for i, tc := range []struct {
		name, contentType string
		data              []byte
		master, sdr       string
	}{
		{"an sRGB HEIC", "image/heic", imageFixture(t, "hdr/srgb.heic"), "", "hdr/srgb.png"},
		{"a JPEG whose gain map is cut off", "image/jpeg", withoutMap, "image/jxl", "hdr/renditions-1/gain-map.png"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			episode, err := pipeline.upload(t, fmt.Sprintf("SDRPAGE%05d", i), tc.contentType, tc.data)
			if err != nil {
				t.Fatalf("UploadEpisodeImages: %v", err)
			}
			if master := pipeline.master(t, episode); master != tc.master {
				t.Errorf("the master is in %q, want %q", master, tc.master)
			}
			pageURL := pipeline.pageURL(t, episode)
			contentType, delivered := pipeline.deliver(t, pageURL, "&hdr=1")
			got := readPicture(t, imageprocessortest.PNG(t, contentType, delivered))
			wide := tc.master != ""
			if got.depth != 8 || got.hasProfile != wide || !wide && !bytes.Equal(got.codePoints, srgb) {
				t.Errorf("the page has %d bits in %v (with a profile: %t), want 8, with a profile: %t", got.depth, got.codePoints, got.hasProfile, wide)
			}
			contentType, delivered = pipeline.deliver(t, pageURL, "")
			got = readPicture(t, imageprocessortest.PNG(t, contentType, delivered))
			if colours, _ := meanDifferences(t, got, opaque(readPicture(t, imageFixture(t, tc.sdr)))); colours > 0.02 {
				t.Errorf("the SDR rendition is off by %.4f, want at most 0.02", colours)
			}
		})
	}
}

// An upload that cannot be read, that needs a feature the service does not have,
// or that is past a limit is refused before it costs memory, and stores nothing.
func TestDBImageProcessorRefusesAnImageItCannotKeep(t *testing.T) {
	t.Parallel()
	service := imageprocessortest.StartService(t, "PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY=1")
	pipeline := startImagePipeline(t, service.URL)
	half := func(name string) []byte {
		data := imageFixture(t, name)
		return data[:len(data)/2]
	}
	for i, tc := range []struct {
		name, contentType string
		data              []byte
	}{
		{"a HEIC cut off", "image/heic", half("hdr/pq-10bit.heic")},
		{"an AVIF cut off", "image/avif", half("hdr/hlg-10bit.avif")},
		{"a JPEG XL cut off", "image/jxl", half("hdr/pq-10bit.jxl")},
		{"a PNG cut off", "image/png", half("hdr/pq-16bit.png")},
		{"an AVIF with a gain map", "image/avif", imageFixture(t, "hdr/gain-map.avif")},
		{"a HEIC with a gain map of Apple's", "image/heic", imageFixture(t, "hdr/apple-gain-map.heic")},
		{"an AVIF with premultiplied transparency", "image/avif", imageFixture(t, "hdr/premultiplied.avif")},
		{"an AVIF image sequence", "image/avif", imageFixture(t, "hdr/sequence.avif")},
		{"an animated JPEG XL", "image/jxl", imageFixture(t, "hdr/animation.jxl")},
		{"a PNG that states 100 million pixels", "image/png", encodePNG(10_000, 10_000, nil)},
		{"a PNG that states a side of 70,000 pixels", "image/png", encodePNG(70_000, 100, nil)},
		{"a JPEG XL of more than 20 MiB", "image/jxl", append(imageFixture(t, "hdr/pq-10bit.jxl"), make([]byte, 20<<20)...)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			episode, err := pipeline.upload(t, fmt.Sprintf("REFUSED%05d", i), tc.contentType, tc.data)
			if connect.CodeOf(err) != connect.CodeInvalidArgument {
				t.Errorf("UploadEpisodeImages: %v, want %v", err, connect.CodeInvalidArgument)
			}
			var pages int
			if err := pipeline.pg.DB.QueryRowContext(t.Context(), `SELECT count(*) FROM episode_images WHERE episode_id = $1`, episode.ID).Scan(&pages); err != nil {
				t.Fatalf("count the pages: %v", err)
			}
			if pages != 0 {
				t.Errorf("the episode has %d pages, want none", pages)
			}
		})
	}
	peak, spent := service.PeakMemory(t), service.CPUTime(t)
	t.Logf("the service held up to %d MiB and spent %v", peak>>20, spent)
	if peak > 128<<20 || spent > 5*time.Second {
		t.Errorf("the service held up to %d MiB and spent %v, want at most 128 MiB and 5s", peak>>20, spent)
	}
}

// The service holds no more memory than its README states for one conversion at a
// time, and spends no more of a CPU than an image is allowed. On a runner of CI,
// the page of 24 million pixels took 1.2 GiB and 13 seconds of a CPU, and the one
// of 40 million 0.9 GiB and 15 seconds. It is not run in parallel: under the load
// of the other tests an HDR rendition may miss the 15 seconds it has, and the
// answer is then the SDR one.
func TestDBImageProcessorHoldsItsBoundsOnTheLargestHDRPage(t *testing.T) {
	const (
		maxMemory = 1536<<20 + 168<<20
		maxCPU    = 60 * time.Second
	)
	for _, tc := range []struct {
		name          string
		width, height int
		// query asks for the largest HDR rendition the page has.
		query string
	}{
		// The largest image the service encodes as an AVIF, at its full size.
		{"24 million pixels", 6000, 4000, "&hdr=1"},
		// The largest image it takes.
		{"40 million pixels", 7300, 5470, "&hdr=1&w=2048"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			service := imageprocessortest.StartService(t, "PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY=1")
			pipeline := startImagePipeline(t, service.URL)
			start := time.Now()
			episode, err := pipeline.upload(t, "LARGEPAGE001", "image/png", detailedPNG(tc.width, tc.height))
			if err != nil {
				t.Fatalf("UploadEpisodeImages: %v", err)
			}
			t.Logf("the upload took %v, up to %d MiB, and %v of a CPU", time.Since(start), service.PeakMemory(t)>>20, service.CPUTime(t))
			start = time.Now()
			contentType, delivered := pipeline.deliver(t, pipeline.pageURL(t, episode), tc.query)
			peak, spent := service.PeakMemory(t), service.CPUTime(t)
			t.Logf("with its delivery, which took %v, up to %d MiB, and %v of a CPU", time.Since(start), peak>>20, spent)
			if contentType != "image/avif" {
				t.Fatalf("the HDR rendition is in %q, want an AVIF", contentType)
			}
			if got := readPicture(t, imageprocessortest.PNG(t, contentType, delivered)); got.depth != 12 || !bytes.Equal(got.codePoints, pq) {
				t.Errorf("the HDR rendition has %d bits in %v, want 12 in %v", got.depth, got.codePoints, pq)
			}
			if peak > maxMemory || spent > maxCPU {
				t.Errorf("the service held up to %d MiB and spent %v, want at most %d MiB and %v", peak>>20, spent, maxMemory>>20, maxCPU)
			}
		})
	}
}

// detailedPNG is a page of 16 bits a channel with transparency. Its rows repeat a
// pattern of 64 pixels, so that it stays within the size of an upload while an
// AVIF of it has detail to encode everywhere.
func detailedPNG(width, height int) []byte {
	return encodePNG(width, height, func(row []byte, y int) {
		noise := rand.New(rand.NewPCG(1, uint64(y)))
		const pattern = 64 * 8
		for i := 0; i < pattern; i += 2 {
			value := 0x4000 + y*0x4000/height + noise.IntN(0x400)
			if i%8 == 6 {
				value = 0xffff - noise.IntN(0x400)
			}
			binary.BigEndian.PutUint16(row[i:], uint16(value))
		}
		for filled := pattern; filled < len(row); filled *= 2 {
			copy(row[filled:], row[:filled])
		}
	})
}

// encodePNG is a PNG in PQ of 16 bits a channel with transparency, whose rows
// fill writes, or that ends after its header without fill. [image/png] writes no
// chunk that names a color space.
func encodePNG(width, height int, fill func(row []byte, y int)) []byte {
	var samples bytes.Buffer
	if fill != nil {
		compressed := zlib.NewWriter(&samples)
		// The first byte of a row is the filter it went through, zero for none.
		row := make([]byte, 1+width*8)
		for y := range height {
			fill(row[1:], y)
			_, _ = compressed.Write(row)
		}
		_ = compressed.Close()
	}
	header := binary.BigEndian.AppendUint32(nil, uint32(width))
	header = binary.BigEndian.AppendUint32(header, uint32(height))
	header = append(header, 16, 6, 0, 0, 0)
	data := []byte("\x89PNG\r\n\x1a\n")
	for _, chunk := range []struct {
		name    string
		content []byte
	}{{"IHDR", header}, {"cICP", pq}, {"IDAT", samples.Bytes()}, {"IEND", nil}} {
		data = binary.BigEndian.AppendUint32(data, uint32(len(chunk.content)))
		start := len(data)
		data = append(append(data, chunk.name...), chunk.content...)
		data = binary.BigEndian.AppendUint32(data, crc32.ChecksumIEEE(data[start:]))
	}
	return data
}
