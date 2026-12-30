package adminapi

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"strings"
	"sync"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

func brandingSourcePNG(t *testing.T, width, height int) []byte {
	t.Helper()

	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := range height {
		for x := range width {
			img.Set(x, y, color.RGBA{R: uint8(x % 255), G: uint8(y % 255), B: 0x40, A: 0xff})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png.Encode: %v", err)
	}
	return buf.Bytes()
}

func TestDBTenantIconUploadReplaceAndDelete(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	themes := env.themeClient()

	uploaded, err := themes.UploadTenantIcon(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UploadTenantIconRequest{
		Tenant:          tenant.tenantContext(),
		IconData:        brandingSourcePNG(t, 128, 96),
		IconContentType: "image/png",
	})
	if err != nil {
		t.Fatalf("UploadTenantIcon: %v", err)
	}
	firstURL := brandingImageURL(uploaded.Theme.IconImageVariants)
	if !strings.HasPrefix(firstURL, "/images/tenants/") {
		t.Fatalf("icon variant url = %q, want a /images/tenants/ URL", firstURL)
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 1 {
		t.Fatalf("tenant_images rows = %d, want 1", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_image_variants WHERE tenant_id = $1", tenant.Tenant.ID); got != 1 {
		t.Fatalf("tenant_image_variants rows = %d, want 1", got)
	}

	// A tenant that never saved a color still gets its theme row created by the
	// upload, and the colors keep their defaults.
	fetched, err := themes.GetTenantTheme(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantThemeRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetTenantTheme: %v", err)
	}
	if brandingImageURL(fetched.Theme.IconImageVariants) != firstURL {
		t.Fatalf("reloaded icon variant url = %q, want %q", brandingImageURL(fetched.Theme.IconImageVariants), firstURL)
	}
	if fetched.Theme.PrimaryColor != "#2b4c8c" {
		t.Fatalf("primary_color = %q, want the column default #2b4c8c", fetched.Theme.PrimaryColor)
	}

	replaced, err := themes.UploadTenantIcon(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UploadTenantIconRequest{
		Tenant:          tenant.tenantContext(),
		IconData:        brandingSourcePNG(t, 64, 64),
		IconContentType: "image/png",
	})
	if err != nil {
		t.Fatalf("UploadTenantIcon (replace): %v", err)
	}
	if brandingImageURL(replaced.Theme.IconImageVariants) == firstURL {
		t.Fatalf("icon variant url did not change on replace: %q", brandingImageURL(replaced.Theme.IconImageVariants))
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 1 {
		t.Fatalf("tenant_images rows after replace = %d, want 1", got)
	}

	deleted, err := themes.DeleteTenantIcon(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.DeleteTenantIconRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("DeleteTenantIcon: %v", err)
	}
	if brandingImageURL(deleted.Theme.IconImageVariants) != "" {
		t.Fatalf("icon variant url after delete = %q, want empty", brandingImageURL(deleted.Theme.IconImageVariants))
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 0 {
		t.Fatalf("tenant_images rows after delete = %d, want 0", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_image_variants WHERE tenant_id = $1", tenant.Tenant.ID); got != 0 {
		t.Fatalf("tenant_image_variants rows after delete = %d, want 0", got)
	}
}

func TestDBTenantIconIsPerTenant(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	first, second := seedTwoTenants(t, env)
	themes := env.themeClient()

	if _, err := themes.UploadTenantIcon(testutil.WithBearer(context.Background(), first.token()), &publiraadminv1.UploadTenantIconRequest{
		Tenant:          first.tenantContext(),
		IconData:        brandingSourcePNG(t, 64, 64),
		IconContentType: "image/png",
	}); err != nil {
		t.Fatalf("UploadTenantIcon: %v", err)
	}

	other, err := themes.GetTenantTheme(testutil.WithBearer(context.Background(), second.token()), &publiraadminv1.GetTenantThemeRequest{
		Tenant: second.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetTenantTheme: %v", err)
	}
	if brandingImageURL(other.Theme.IconImageVariants) != "" {
		t.Fatalf("second tenant icon variant url = %q, want empty", brandingImageURL(other.Theme.IconImageVariants))
	}
}

// Concurrent changes must not each read the same previous icon: the one that
// commits last would then leave the image the other stored behind with nothing
// pointing at it.
func TestDBTenantIconConcurrentChangesLeaveOneImage(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	themes := env.themeClient()
	icon := brandingSourcePNG(t, 64, 64)

	const concurrentUploads = 4
	var wg sync.WaitGroup
	errs := make([]error, concurrentUploads)
	for i := range concurrentUploads {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = themes.UploadTenantIcon(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UploadTenantIconRequest{
				Tenant:          tenant.tenantContext(),
				IconData:        icon,
				IconContentType: "image/png",
			})
		}()
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("UploadTenantIcon[%d]: %v", i, err)
		}
	}

	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 1 {
		t.Fatalf("tenant_images rows = %d, want 1", got)
	}

	fetched, err := themes.GetTenantTheme(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantThemeRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetTenantTheme: %v", err)
	}
	surviving := env.countRows(t,
		"SELECT count(*) FROM tenant_images WHERE tenant_id = $1 AND '/images/tenants/' || id::text || '/icon' = $2",
		tenant.Tenant.ID, brandingImageURL(fetched.Theme.IconImageVariants))
	if surviving != 1 {
		t.Fatalf("icon variant url %q does not point at the surviving tenant image", brandingImageURL(fetched.Theme.IconImageVariants))
	}
}

func TestDBTenantLogoUploadReplaceAndDelete(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	themes := env.themeClient()

	uploaded, err := themes.UploadTenantLogo(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UploadTenantLogoRequest{
		Tenant:          tenant.tenantContext(),
		LogoData:        brandingSourcePNG(t, 320, 80),
		LogoContentType: "image/png",
	})
	if err != nil {
		t.Fatalf("UploadTenantLogo: %v", err)
	}
	firstURL := brandingImageURL(uploaded.Theme.LogoImageVariants)
	if !strings.HasPrefix(firstURL, "/images/tenants/") {
		t.Fatalf("logo variant url = %q, want a /images/tenants/ URL", firstURL)
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 1 {
		t.Fatalf("tenant_images rows = %d, want 1", got)
	}

	// The stored variant keeps the source aspect ratio: a wordmark that came
	// back square would mean the icon's center crop leaked into this path.
	if got := env.countRows(t,
		"SELECT count(*) FROM tenant_image_variants WHERE tenant_id = $1 AND width = 320 AND height = 80",
		tenant.Tenant.ID); got != 1 {
		t.Fatalf("tenant_image_variants rows at 320x80 = %d, want 1", got)
	}

	// A tenant that never saved a color still gets its theme row created by the
	// upload, and the colors keep their defaults.
	fetched, err := themes.GetTenantTheme(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.GetTenantThemeRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("GetTenantTheme: %v", err)
	}
	if brandingImageURL(fetched.Theme.LogoImageVariants) != firstURL {
		t.Fatalf("reloaded logo variant url = %q, want %q", brandingImageURL(fetched.Theme.LogoImageVariants), firstURL)
	}
	if fetched.Theme.PrimaryColor != "#2b4c8c" {
		t.Fatalf("primary_color = %q, want the column default #2b4c8c", fetched.Theme.PrimaryColor)
	}

	replaced, err := themes.UploadTenantLogo(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UploadTenantLogoRequest{
		Tenant:          tenant.tenantContext(),
		LogoData:        brandingSourcePNG(t, 240, 120),
		LogoContentType: "image/png",
	})
	if err != nil {
		t.Fatalf("UploadTenantLogo (replace): %v", err)
	}
	if brandingImageURL(replaced.Theme.LogoImageVariants) == firstURL {
		t.Fatalf("logo variant url did not change on replace: %q", brandingImageURL(replaced.Theme.LogoImageVariants))
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 1 {
		t.Fatalf("tenant_images rows after replace = %d, want 1", got)
	}

	deleted, err := themes.DeleteTenantLogo(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.DeleteTenantLogoRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("DeleteTenantLogo: %v", err)
	}
	if brandingImageURL(deleted.Theme.LogoImageVariants) != "" {
		t.Fatalf("logo variant url after delete = %q, want empty", brandingImageURL(deleted.Theme.LogoImageVariants))
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 0 {
		t.Fatalf("tenant_images rows after delete = %d, want 0", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_image_variants WHERE tenant_id = $1", tenant.Tenant.ID); got != 0 {
		t.Fatalf("tenant_image_variants rows after delete = %d, want 0", got)
	}
}

// The icon and the logo share tenant_images, so each write has to leave the
// other slot alone — including the delete, which drops the image the theme
// pointed at.
func TestDBTenantLogoAndIconAreIndependent(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	themes := env.themeClient()

	iconUploaded, err := themes.UploadTenantIcon(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UploadTenantIconRequest{
		Tenant:          tenant.tenantContext(),
		IconData:        brandingSourcePNG(t, 64, 64),
		IconContentType: "image/png",
	})
	if err != nil {
		t.Fatalf("UploadTenantIcon: %v", err)
	}
	iconURL := brandingImageURL(iconUploaded.Theme.IconImageVariants)

	logoUploaded, err := themes.UploadTenantLogo(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.UploadTenantLogoRequest{
		Tenant:          tenant.tenantContext(),
		LogoData:        brandingSourcePNG(t, 320, 80),
		LogoContentType: "image/png",
	})
	if err != nil {
		t.Fatalf("UploadTenantLogo: %v", err)
	}
	if brandingImageURL(logoUploaded.Theme.IconImageVariants) != iconURL {
		t.Fatalf("icon variant url changed on a logo upload: %q, want %q", brandingImageURL(logoUploaded.Theme.IconImageVariants), iconURL)
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 2 {
		t.Fatalf("tenant_images rows = %d, want 2", got)
	}

	deleted, err := themes.DeleteTenantLogo(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.DeleteTenantLogoRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("DeleteTenantLogo: %v", err)
	}
	if brandingImageURL(deleted.Theme.LogoImageVariants) != "" {
		t.Fatalf("logo variant url after delete = %q, want empty", brandingImageURL(deleted.Theme.LogoImageVariants))
	}
	if brandingImageURL(deleted.Theme.IconImageVariants) != iconURL {
		t.Fatalf("icon variant url after a logo delete = %q, want %q", brandingImageURL(deleted.Theme.IconImageVariants), iconURL)
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 1 {
		t.Fatalf("tenant_images rows after the logo delete = %d, want 1", got)
	}
}

func brandingSourceJPEG(t *testing.T, width, height int) []byte {
	t.Helper()

	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := range height {
		for x := range width {
			img.Set(x, y, color.RGBA{R: uint8(x % 255), G: uint8(y % 255), B: 0x40, A: 0xff})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, nil); err != nil {
		t.Fatalf("jpeg.Encode: %v", err)
	}
	return buf.Bytes()
}

// The sign-in image is a third slot on the same tenant_images, so its writes
// leave the logo alone, and its variant is stored at the upload's own
// proportions and format.
func TestDBTenantSignInImageUploadReplaceAndDelete(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	themes := env.themeClient()
	ctx := testutil.WithBearer(context.Background(), tenant.token())

	logoUploaded, err := themes.UploadTenantLogo(ctx, &publiraadminv1.UploadTenantLogoRequest{
		Tenant:          tenant.tenantContext(),
		LogoData:        brandingSourcePNG(t, 320, 80),
		LogoContentType: "image/png",
	})
	if err != nil {
		t.Fatalf("UploadTenantLogo: %v", err)
	}
	logoURL := brandingImageURL(logoUploaded.Theme.LogoImageVariants)

	unset, err := themes.GetTenantTheme(ctx, &publiraadminv1.GetTenantThemeRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("GetTenantTheme: %v", err)
	}
	if len(unset.Theme.SignInImageVariants) != 0 || unset.Theme.SignInImageUpdatedAt != "" {
		t.Fatalf("sign-in image before an upload = %d variants updated at %q, want none", len(unset.Theme.SignInImageVariants), unset.Theme.SignInImageUpdatedAt)
	}

	uploaded, err := themes.UploadTenantSignInImage(ctx, &publiraadminv1.UploadTenantSignInImageRequest{
		Tenant:           tenant.tenantContext(),
		ImageData:        brandingSourceJPEG(t, 600, 800),
		ImageContentType: "image/jpeg",
	})
	if err != nil {
		t.Fatalf("UploadTenantSignInImage: %v", err)
	}
	firstURL := brandingImageURL(uploaded.Theme.SignInImageVariants)
	if !strings.HasPrefix(firstURL, "/images/tenants/") || !strings.HasSuffix(firstURL, "/sign_in") {
		t.Fatalf("sign-in image variant url = %q, want a /images/tenants/{id}/sign_in URL", firstURL)
	}
	if uploaded.Theme.SignInImageUpdatedAt == "" {
		t.Fatal("sign_in_image_updated_at is empty, want the stored image's timestamp")
	}
	if brandingImageURL(uploaded.Theme.LogoImageVariants) != logoURL {
		t.Fatalf("logo variant url changed on a sign-in image upload: %q, want %q", brandingImageURL(uploaded.Theme.LogoImageVariants), logoURL)
	}
	if got := env.countRows(t,
		"SELECT count(*) FROM tenant_image_variants WHERE tenant_id = $1 AND variant_type = 'sign_in' AND width = 600 AND height = 800 AND content_type = 'image/jpeg'",
		tenant.Tenant.ID); got != 1 {
		t.Fatalf("sign_in variants stored as a 600x800 JPEG = %d, want 1", got)
	}

	fetched, err := themes.GetTenantTheme(ctx, &publiraadminv1.GetTenantThemeRequest{Tenant: tenant.tenantContext()})
	if err != nil {
		t.Fatalf("GetTenantTheme: %v", err)
	}
	if brandingImageURL(fetched.Theme.SignInImageVariants) != firstURL {
		t.Fatalf("reloaded sign-in image variant url = %q, want %q", brandingImageURL(fetched.Theme.SignInImageVariants), firstURL)
	}

	replaced, err := themes.UploadTenantSignInImage(ctx, &publiraadminv1.UploadTenantSignInImageRequest{
		Tenant:           tenant.tenantContext(),
		ImageData:        brandingSourcePNG(t, 800, 600),
		ImageContentType: "image/png",
	})
	if err != nil {
		t.Fatalf("UploadTenantSignInImage (replace): %v", err)
	}
	if brandingImageURL(replaced.Theme.SignInImageVariants) == firstURL {
		t.Fatalf("sign-in image variant url did not change on replace: %q", brandingImageURL(replaced.Theme.SignInImageVariants))
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 2 {
		t.Fatalf("tenant_images rows after replace = %d, want the logo and the sign-in image", got)
	}

	deleted, err := themes.DeleteTenantSignInImage(ctx, &publiraadminv1.DeleteTenantSignInImageRequest{
		Tenant: tenant.tenantContext(),
	})
	if err != nil {
		t.Fatalf("DeleteTenantSignInImage: %v", err)
	}
	if len(deleted.Theme.SignInImageVariants) != 0 || deleted.Theme.SignInImageUpdatedAt != "" {
		t.Fatalf("sign-in image after delete = %d variants updated at %q, want none", len(deleted.Theme.SignInImageVariants), deleted.Theme.SignInImageUpdatedAt)
	}
	if brandingImageURL(deleted.Theme.LogoImageVariants) != logoURL {
		t.Fatalf("logo variant url after a sign-in image delete = %q, want %q", brandingImageURL(deleted.Theme.LogoImageVariants), logoURL)
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_images WHERE tenant_id = $1", tenant.Tenant.ID); got != 1 {
		t.Fatalf("tenant_images rows after the sign-in image delete = %d, want 1", got)
	}
	if got := env.countRows(t, "SELECT count(*) FROM tenant_image_variants WHERE tenant_id = $1 AND variant_type = 'sign_in'", tenant.Tenant.ID); got != 0 {
		t.Fatalf("sign_in variants after delete = %d, want 0", got)
	}
}
