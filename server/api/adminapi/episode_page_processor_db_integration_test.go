package adminapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"

	"github.com/publira/publira/server/internal/episodeimages"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiraimagev1 "github.com/publira/publira/server/internal/proto/gen/publira/image/v1"
	publiraimagev1connect "github.com/publira/publira/server/internal/proto/gen/publira/image/v1/publiraimagev1connect"
	"github.com/publira/publira/server/internal/testutil"
)

// pageProcessorStub answers every page with one rendition of a size no page
// here has, or with err.
type pageProcessorStub struct {
	publiraimagev1connect.UnimplementedImageVariantServiceHandler
	err error
}

func (s *pageProcessorStub) GeneratePageVariants(context.Context, *publiraimagev1.GeneratePageVariantsRequest) (*publiraimagev1.GeneratePageVariantsResponse, error) {
	if s.err != nil {
		return nil, s.err
	}
	return &publiraimagev1.GeneratePageVariantsResponse{Variants: []*publiraimagev1.ImageVariant{
		{Image: []byte("made by the service"), ContentType: "image/jpeg", Width: 321, Height: 654},
	}}, nil
}

// With the image processing service configured, a page that is uploaded, that
// comes in an archive, or that replaces another is stored as the service made
// it, and a failure of the service stores nothing and says nothing of itself.
func TestDBEpisodePagesAreMadeByTheImageProcessingService(t *testing.T) {
	t.Parallel()

	stub := &pageProcessorStub{}
	rpc := connect.NewServer()
	publiraimagev1connect.RegisterImageVariantServiceHandler(rpc, stub)
	mux := http.NewServeMux()
	connecthttp.Mount(mux, rpc)
	service := httptest.NewServer(mux)
	t.Cleanup(service.Close)

	store := &recordingStorageProvider{}
	env := newAdminDBEnvWith(t, store, openMailGuard(), nil, nil, func(server *adminServer) {
		server.pageProcessor = episodeimages.NewProcessor(service.URL)
	})
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.seriesClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())
	seriesPublicID := createDBSeries(t, client, tenant, "Paged Series")
	episodeID := env.episodeID(t, createDBEpisodeWithPages(t, env, tenant, seriesPublicID, 1))
	pages := episodePageIDs(t, env, tenant, episodeID)

	uploadPage := func() error {
		_, err := client.UploadEpisodeImages(ctx, &publiraadminv1.UploadEpisodeImagesRequest{
			Tenant:    tenant.tenantContext(),
			EpisodeId: episodeID,
			Images:    []*publiraadminv1.EpisodeImageUpload{{ContentType: "image/png", Data: oneByOnePNG}},
		})
		return err
	}
	if err := uploadPage(); err != nil {
		t.Fatalf("UploadEpisodeImages: %v", err)
	}
	if _, err := client.UploadEpisodeImages(ctx, &publiraadminv1.UploadEpisodeImagesRequest{
		Tenant:             tenant.tenantContext(),
		SeriesId:           env.seriesID(t, seriesPublicID),
		EpisodeId:          episodeID,
		ArchiveData:        makeZipArchive(t, archiveEntry{name: "001.png", data: oneByOnePNG}),
		ArchiveFilename:    "pages.zip",
		ArchiveContentType: "application/zip",
	}); err != nil {
		t.Fatalf("UploadEpisodeImages of an archive: %v", err)
	}
	replaced, err := client.ReplaceEpisodeImage(ctx, &publiraadminv1.ReplaceEpisodeImageRequest{
		Tenant:      tenant.tenantContext(),
		EpisodeId:   episodeID,
		ImageId:     pages[0],
		ContentType: "image/png",
		Data:        oneByOnePNG,
	})
	if err != nil {
		t.Fatalf("ReplaceEpisodeImage: %v", err)
	}
	if len(replaced.Images) != 3 {
		t.Fatalf("pages = %d, want 3", len(replaced.Images))
	}
	for i, page := range replaced.Images {
		if page.Width != 321 || page.Height != 654 {
			t.Errorf("page %d = %dx%d, want the 321x654 the service made", i, page.Width, page.Height)
		}
	}

	stored, before := len(store.recorded()), episodePageIDs(t, env, tenant, episodeID)
	stub.err = connect.NewError(connect.CodeInternal, "the codec panicked")
	err = uploadPage()
	if connectErr, ok := errors.AsType[*connect.Error](err); !ok || connectErr.Code() != connect.CodeInternal || connectErr.Message() != "internal server error" {
		t.Fatalf("UploadEpisodeImages while the service fails = %v, want internal without its text", err)
	}
	if len(store.recorded()) != stored || !slices.Equal(episodePageIDs(t, env, tenant, episodeID), before) {
		t.Fatal("a failure of the service changed the pages")
	}
}
