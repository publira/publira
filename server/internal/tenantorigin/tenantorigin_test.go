package tenantorigin

import (
	"database/sql"
	"errors"
	"testing"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

func TestSite(t *testing.T) {
	tests := []struct {
		name   string
		scheme Scheme
		domain string
		want   string
	}{
		{name: "defaults to https with no port", domain: "store.example", want: "https://store.example"},
		{name: "drops a saved scheme and trailing slash", domain: " https://store.example/ ", want: "https://store.example"},
		{name: "takes the scheme it is given", scheme: HTTP, domain: "comics.localhost", want: "http://comics.localhost"},
		{name: "keeps a port saved on the domain", scheme: HTTP, domain: "comics.localhost:3180", want: "http://comics.localhost:3180"},
		{name: "keeps a saved https port under an http scheme", scheme: HTTP, domain: "store.example:443", want: "http://store.example:443"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := tt.scheme.Site(dbmodels.Tenant{Domain: tt.domain})
			if err != nil {
				t.Fatalf("Site: %v", err)
			}
			if got.String() != tt.want {
				t.Fatalf("Site = %q, want %q", got.String(), tt.want)
			}
		})
	}
}

func TestSiteRequiresADomain(t *testing.T) {
	if _, err := HTTPS.Site(dbmodels.Tenant{Domain: " / "}); !errors.Is(err, ErrDomainNotConfigured) {
		t.Fatalf("Site error = %v, want %v", err, ErrDomainNotConfigured)
	}
}

func TestAdminConsole(t *testing.T) {
	tests := []struct {
		name        string
		scheme      Scheme
		domain      string
		adminDomain sql.NullString
		want        string
	}{
		{name: "prefers the saved admin domain", domain: "store.example", adminDomain: sql.NullString{String: "console.example", Valid: true}, want: "https://console.example"},
		{name: "derives the admin host from the storefront domain", domain: "store.example", want: "https://admin.store.example"},
		{name: "derives the admin host when the saved one is blank", domain: "https://store.example/", adminDomain: sql.NullString{String: " ", Valid: true}, want: "https://admin.store.example"},
		{name: "keeps a port saved on the admin domain", scheme: HTTP, domain: "comics.localhost", adminDomain: sql.NullString{String: "console.example:9443", Valid: true}, want: "http://console.example:9443"},
		{name: "keeps a port saved on the storefront domain when deriving the console host", scheme: HTTP, domain: "comics.localhost:3180", want: "http://admin.comics.localhost:3180"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := tt.scheme.AdminConsole(dbmodels.Tenant{Domain: tt.domain, AdminDomain: tt.adminDomain})
			if err != nil {
				t.Fatalf("AdminConsole: %v", err)
			}
			if got.String() != tt.want {
				t.Fatalf("AdminConsole = %q, want %q", got.String(), tt.want)
			}
		})
	}
}

func TestAdminConsoleRequiresADomain(t *testing.T) {
	if _, err := HTTPS.AdminConsole(dbmodels.Tenant{}); !errors.Is(err, ErrAdminDomainNotConfigured) {
		t.Fatalf("AdminConsole error = %v, want %v", err, ErrAdminDomainNotConfigured)
	}
}

func TestParseScheme(t *testing.T) {
	for value, want := range map[string]Scheme{"": HTTPS, " ": HTTPS, "https": HTTPS, "http": HTTP, " HTTP ": HTTP} {
		if got, err := parseScheme(value); err != nil || got != want {
			t.Errorf("parseScheme(%q) = %q, %v, want %q", value, got, err, want)
		}
	}
	if got, err := parseScheme("ftp"); err == nil {
		t.Errorf("parseScheme(ftp) = %q, want an error", got)
	}
}

func TestImages(t *testing.T) {
	tests := []struct {
		name        string
		scheme      Scheme
		imageDomain string
		want        string
	}{
		{name: "defaults to https", imageDomain: "images.example", want: "https://images.example"},
		{name: "drops a saved scheme and trailing slash", imageDomain: " https://images.example/ ", want: "https://images.example"},
		{name: "takes the scheme it is given", scheme: HTTP, imageDomain: "images.localhost", want: "http://images.localhost"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := tt.scheme.Images(dbmodels.Tenant{Domain: "store.example", ImageDomain: sql.NullString{String: tt.imageDomain, Valid: true}})
			if err != nil {
				t.Fatalf("Images: %v", err)
			}
			if got.String() != tt.want {
				t.Fatalf("Images = %q, want %q", got.String(), tt.want)
			}
		})
	}
}

func TestImagesRequiresAnImageDomain(t *testing.T) {
	for _, imageDomain := range []sql.NullString{{}, {String: " / ", Valid: true}} {
		if _, err := HTTPS.Images(dbmodels.Tenant{Domain: "store.example", ImageDomain: imageDomain}); !errors.Is(err, ErrImageDomainNotConfigured) {
			t.Fatalf("Images(%+v) error = %v, want %v", imageDomain, err, ErrImageDomainNotConfigured)
		}
	}
}
