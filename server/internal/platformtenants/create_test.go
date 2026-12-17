package platformtenants

import (
	"database/sql"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/tenanttz"
)

func validParams() CreateParams {
	return CreateParams{
		Name:          "Example Comics",
		Domain:        "example.com",
		DefaultLocale: "en",
	}
}

func TestValidateNormalizesTheRequest(t *testing.T) {
	c, err := CreateParams{
		Name:               "  Example Comics  ",
		Domain:             " example.com ",
		AdminDomain:        " admin.example.com ",
		DefaultLocale:      " en ",
		InitialAdminEmails: []string{" Owner@Example.com ", "", "  ", "owner@example.com", "editor@example.com"},
	}.Validate()
	if err != nil {
		t.Fatalf("Validate: %v", err)
	}
	if c.name != "Example Comics" || c.domain != "example.com" || c.defaultLocale != "en" {
		t.Fatalf("creation = %+v, want the values trimmed", c)
	}
	if want := (sql.NullString{String: "admin.example.com", Valid: true}); c.adminDomain != want {
		t.Fatalf("admin domain = %+v, want %+v", c.adminDomain, want)
	}
	if got, want := c.InitialAdminEmails(), []string{"owner@example.com", "editor@example.com"}; !slices.Equal(got, want) {
		t.Fatalf("initial admin emails = %q, want %q", got, want)
	}
}

// A blank time zone is left for Create to fill with the platform's default.
func TestValidateTrimsTheTimeZoneAndLeavesABlankOneUnset(t *testing.T) {
	for _, tc := range []struct{ given, want string }{
		{given: " Asia/Tokyo ", want: "Asia/Tokyo"},
		{given: "  ", want: ""},
	} {
		p := validParams()
		p.Timezone = tc.given
		c, err := p.Validate()
		if err != nil {
			t.Fatalf("Validate(%q): %v", tc.given, err)
		}
		if c.timezone != tc.want {
			t.Fatalf("time zone = %q, want %q", c.timezone, tc.want)
		}
	}
}

func TestValidateLeavesABlankAdminDomainUnset(t *testing.T) {
	p := validParams()
	p.AdminDomain = "   "
	c, err := p.Validate()
	if err != nil {
		t.Fatalf("Validate: %v", err)
	}
	if c.adminDomain.Valid {
		t.Fatalf("admin domain = %+v, want NULL", c.adminDomain)
	}
}

func TestValidateRefusesAField(t *testing.T) {
	for _, tc := range []struct {
		name   string
		modify func(*CreateParams)
		field  string
		err    error
	}{
		{name: "blank name", modify: func(p *CreateParams) { p.Name = "  " }, field: FieldName, err: ErrNameRequired},
		{name: "blank domain", modify: func(p *CreateParams) { p.Domain = "" }, field: FieldDomain, err: ErrDomainRequired},
		{name: "missing locale", modify: func(p *CreateParams) { p.DefaultLocale = "" }, field: FieldDefaultLocale, err: locale.ErrInvalid},
		{name: "unsupported locale", modify: func(p *CreateParams) { p.DefaultLocale = "en-US" }, field: FieldDefaultLocale, err: locale.ErrInvalid},
		{name: "unknown time zone", modify: func(p *CreateParams) { p.Timezone = "Mars/Olympus_Mons" }, field: FieldTimezone, err: tenanttz.ErrInvalid},
		{name: "server-local time zone", modify: func(p *CreateParams) { p.Timezone = "Local" }, field: FieldTimezone, err: tenanttz.ErrInvalid},
		{
			name:   "malformed admin email",
			modify: func(p *CreateParams) { p.InitialAdminEmails = []string{"owner@example.com", "not-an-address"} },
			field:  FieldInitialAdminEmails,
			err:    ErrInvalidInitialAdminEmails,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := validParams()
			tc.modify(&p)
			_, err := p.Validate()
			var invalid *fielderr.Invalid
			if !errors.As(err, &invalid) {
				t.Fatalf("err = %v, want *fielderr.Invalid", err)
			}
			if invalid.Field != tc.field {
				t.Fatalf("field = %q, want %q", invalid.Field, tc.field)
			}
			if !errors.Is(err, tc.err) {
				t.Fatalf("err = %v, want %v", err, tc.err)
			}
		})
	}
}

func TestValidateNormalizesTheHosts(t *testing.T) {
	for _, tc := range []struct{ given, want string }{
		{given: "Shop.Example.com.", want: "shop.example.com"},
		{given: " SHOP.example.COM ", want: "shop.example.com"},
		{given: "localhost:3080", want: "localhost:3080"},
		{given: "LocalHost.:03080", want: "localhost:3080"},
		{given: "Bücher.Example", want: "xn--bcher-kva.example"},
		{given: "127.0.0.1:8080", want: "127.0.0.1:8080"},
	} {
		p := validParams()
		name := strings.TrimSpace(tc.given)
		p.Domain, p.AdminDomain, p.ImageDomain = tc.given, "Console."+name, "Images."+name
		c, err := p.Validate()
		if err != nil {
			t.Fatalf("Validate(%q): %v", tc.given, err)
		}
		if c.domain != tc.want {
			t.Fatalf("domain %q = %q, want %q", tc.given, c.domain, tc.want)
		}
		if want := (sql.NullString{String: "console." + tc.want, Valid: true}); c.adminDomain != want {
			t.Fatalf("admin domain %q = %+v, want %+v", tc.given, c.adminDomain, want)
		}
		if want := (sql.NullString{String: "images." + tc.want, Valid: true}); c.imageDomain != want {
			t.Fatalf("image domain %q = %+v, want %+v", tc.given, c.imageDomain, want)
		}
	}
}

func TestValidateRefusesAHostThatIsNotAHostName(t *testing.T) {
	for _, given := range []string{
		"https://shop.example.com",
		"shop.example.com/path",
		"owner@shop.example.com",
		"shop.example.com:",
		"shop.example.com:0",
		"shop.example.com:65536",
		"shop.example.com:+80",
		"shop.example.com:http",
		"[::1]:8080",
		"shop..example.com",
		".shop.example.com",
		"-shop.example.com",
		"shop_example.com",
		"shop example.com",
		strings.Repeat("a", 64) + ".example.com",
		strings.Repeat(strings.Repeat("a", 63)+".", 4) + "com",
	} {
		for _, tc := range []struct {
			field  string
			modify func(*CreateParams)
		}{
			{field: FieldDomain, modify: func(p *CreateParams) { p.Domain = given }},
			{field: FieldAdminDomain, modify: func(p *CreateParams) { p.AdminDomain = given }},
			{field: FieldImageDomain, modify: func(p *CreateParams) { p.ImageDomain = given }},
		} {
			p := validParams()
			tc.modify(&p)
			_, err := p.Validate()
			if fielderr.Field(err) != tc.field || !errors.Is(err, ErrInvalidHost) {
				t.Fatalf("%s %q: err = %v, want ErrInvalidHost on %s", tc.field, given, err, tc.field)
			}
		}
	}
}

func TestUpdateValidateNormalizesAndRefusesTheHosts(t *testing.T) {
	domain, adminDomain, imageDomain := "Shop.Example.com.", "Console.Example.com", "Images.Example.com."
	id := uuid.Must(uuid.NewV7())
	c, err := UpdateParams{ID: id, Domain: &domain, AdminDomain: &adminDomain, ImageDomain: &imageDomain}.Validate()
	if err != nil {
		t.Fatalf("Validate: %v", err)
	}
	if *c.domain != "shop.example.com" ||
		*c.adminDomain != (sql.NullString{String: "console.example.com", Valid: true}) ||
		*c.imageDomain != (sql.NullString{String: "images.example.com", Valid: true}) {
		t.Fatalf("change = %q %+v %+v, want the hosts normalized", *c.domain, *c.adminDomain, *c.imageDomain)
	}

	invalid := "https://shop.example.com"
	for _, tc := range []struct {
		field  string
		params UpdateParams
	}{
		{field: FieldDomain, params: UpdateParams{ID: id, Domain: &invalid}},
		{field: FieldAdminDomain, params: UpdateParams{ID: id, AdminDomain: &invalid}},
		{field: FieldImageDomain, params: UpdateParams{ID: id, ImageDomain: &invalid}},
	} {
		if _, err := tc.params.Validate(); fielderr.Field(err) != tc.field || !errors.Is(err, ErrInvalidHost) {
			t.Fatalf("%s: err = %v, want ErrInvalidHost on %s", tc.field, err, tc.field)
		}
	}
}
