package platformtenants

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/tenantstatus"
	"github.com/publira/publira/server/internal/testutil"
)

// inPlatformTx runs fn as publira_platform and commits when it succeeds.
func inPlatformTx(t *testing.T, pg *testutil.PostgresEnv, fn func(tx *sql.Tx) error) error {
	t.Helper()
	ctx := context.Background()
	tx, err := pg.OpenPlatformDB(t).BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer tx.Rollback() //nolint:errcheck
	if err := fn(tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}
	return nil
}

func ptr(s string) *string { return &s }

func TestFindNamesATenantByPublicIDOrDomain(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	seeded := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	q := dbmodels.New(pg.DB)

	for _, ref := range []string{"TENANTAAAAAA", " tenant-a.example.com "} {
		tenant, err := Find(context.Background(), q, ref)
		if err != nil {
			t.Fatalf("Find(%q): %v", ref, err)
		}
		if tenant.ID != seeded.ID {
			t.Fatalf("Find(%q) = %s, want %s", ref, tenant.PublicID, seeded.PublicID)
		}
	}
	if _, err := Find(context.Background(), q, "other.example.com"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown domain: err = %v, want ErrNotFound", err)
	}
	if _, err := Find(context.Background(), q, " "); fielderr.Field(err) != FieldTenant {
		t.Fatalf("blank: err = %v, want a refusal on %s", err, FieldTenant)
	}
}

// A domain is found as it is given before it is found in its normalized form,
// which another tenant can hold beside a row stored before hosts were
// normalized.
func TestFindPrefersTheDomainAsItIsGiven(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	normalized := pg.SeedTenant(t, "TENANTLOWER", "taken.example.com", "Lower")
	legacy := pg.SeedTenant(t, "TENANTUPPER", "upper.example.com", "Upper")
	if _, err := pg.DB.ExecContext(context.Background(),
		`UPDATE tenants SET domain = 'Taken.example.com' WHERE id = $1`, legacy.ID); err != nil {
		t.Fatalf("store the legacy domain: %v", err)
	}
	q := dbmodels.New(pg.DB)

	for _, tc := range []struct {
		ref  string
		want testutil.Tenant
	}{
		{ref: "Taken.example.com", want: legacy},
		{ref: "taken.example.com", want: normalized},
		{ref: "TAKEN.example.com.", want: normalized},
	} {
		tenant, err := Find(context.Background(), q, tc.ref)
		if err != nil {
			t.Fatalf("Find(%q): %v", tc.ref, err)
		}
		if tenant.ID != tc.want.ID {
			t.Fatalf("Find(%q) = %s, want %s", tc.ref, tenant.PublicID, tc.want.PublicID)
		}
	}
}

// A part of a host is matched as it is given, and a whole one in whichever form
// it is written. The characters LIKE reads as wildcards are ordinary here.
func TestListMatchesAPartOfTheNameAndTheDomain(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	pg.SeedTenant(t, "TENANTAAAAAA", "comics.example.com", "Example Comics")
	pg.SeedTenant(t, "TENANTBBBBBB", "xn--bcher-kva.example.net", "100% Novels")
	legacy := pg.SeedTenant(t, "TENANTCCCCCC", "legacy.example.org", "Legacy")
	if _, err := pg.DB.ExecContext(t.Context(), `UPDATE tenants SET domain = 'bücher.example.net' WHERE id = $1`, legacy.ID); err != nil {
		t.Fatalf("store the legacy domain: %v", err)
	}
	q := dbmodels.New(pg.DB)

	for _, tc := range []struct {
		name   string
		filter ListFilter
		want   []string
	}{
		{name: "blank filters", filter: ListFilter{Name: " ", Domain: " "}, want: []string{"TENANTAAAAAA", "TENANTBBBBBB", "TENANTCCCCCC"}},
		{name: "name in another letter case", filter: ListFilter{Name: "COMICS"}, want: []string{"TENANTAAAAAA"}},
		{name: "percent sign", filter: ListFilter{Name: "%"}, want: []string{"TENANTBBBBBB"}},
		{name: "underscore", filter: ListFilter{Name: "_"}},
		{name: "domain suffix", filter: ListFilter{Domain: ".example.com"}, want: []string{"TENANTAAAAAA"}},
		{name: "domain with a trailing dot", filter: ListFilter{Domain: "Comics.Example.com."}, want: []string{"TENANTAAAAAA"}},
		{name: "domain in Unicode", filter: ListFilter{Domain: "bücher.example.net"}, want: []string{"TENANTBBBBBB", "TENANTCCCCCC"}},
		{name: "domain in ASCII", filter: ListFilter{Domain: "xn--bcher-kva.example.net"}, want: []string{"TENANTBBBBBB"}},
		{name: "name of one and domain of another", filter: ListFilter{Name: "comics", Domain: "example.net"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tenants, err := List(t.Context(), q, tc.filter)
			if err != nil {
				t.Fatalf("List: %v", err)
			}
			var got []string
			for _, tenant := range tenants {
				got = append(got, tenant.PublicID)
			}
			slices.Sort(got)
			if !slices.Equal(got, tc.want) {
				t.Fatalf("List(%+v) = %v, want %v", tc.filter, got, tc.want)
			}
		})
	}
}

func TestUpdateChangesOnlyTheFieldsItIsGiven(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	created, err := create(t, pg, auditlog.SystemPlatformActor, CreateParams{
		Name: "Tenant A", Domain: "tenant-a.example.com", AdminDomain: "console.tenant-a.example.com", DefaultLocale: "en",
	})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	tenantID := created.Tenant.ID

	update := func(p UpdateParams) (dbmodels.Tenant, error) {
		p.ID = tenantID
		c, err := p.Validate()
		if err != nil {
			return dbmodels.Tenant{}, err
		}
		var tenant dbmodels.Tenant
		err = inPlatformTx(t, pg, func(tx *sql.Tx) (err error) {
			tenant, err = Update(context.Background(), tx, nil, auditlog.SystemPlatformActor, c)
			return err
		})
		return tenant, err
	}

	tenant, err := update(UpdateParams{Name: ptr(" Renamed ")})
	if err != nil {
		t.Fatalf("rename: %v", err)
	}
	if tenant.Name != "Renamed" || tenant.Domain != "tenant-a.example.com" || tenant.AdminDomain.String != "console.tenant-a.example.com" {
		t.Fatalf("after rename = %+v, want only the name changed", tenant)
	}

	tenant, err = update(UpdateParams{AdminDomain: ptr("")})
	if err != nil {
		t.Fatalf("clear admin domain: %v", err)
	}
	if tenant.AdminDomain.Valid || tenant.Name != "Renamed" {
		t.Fatalf("after clearing = %+v, want the admin domain unset and the name kept", tenant)
	}

	tenant, err = update(UpdateParams{ImageDomain: ptr(" images.tenant-a.example.com ")})
	if err != nil {
		t.Fatalf("set image domain: %v", err)
	}
	if tenant.ImageDomain.String != "images.tenant-a.example.com" || tenant.Name != "Renamed" {
		t.Fatalf("after setting the image domain = %+v, want it stored and the name kept", tenant)
	}
	tenant, err = update(UpdateParams{Name: ptr("Renamed again")})
	if err != nil {
		t.Fatalf("rename again: %v", err)
	}
	if tenant.ImageDomain.String != "images.tenant-a.example.com" {
		t.Fatalf("after a rename = %+v, want the image domain kept", tenant)
	}
	tenant, err = update(UpdateParams{ImageDomain: ptr("")})
	if err != nil {
		t.Fatalf("clear image domain: %v", err)
	}
	if tenant.ImageDomain.Valid || tenant.Name != "Renamed again" {
		t.Fatalf("after clearing = %+v, want the image domain unset and the name kept", tenant)
	}

	if _, err := (UpdateParams{ID: tenantID}).Validate(); !errors.Is(err, ErrNoChange) {
		t.Fatalf("nothing to change: err = %v, want ErrNoChange", err)
	}

	pg.SeedTenant(t, "TENANTBBBBBB", "tenant-b.example.com", "Tenant B")
	var conflict *fielderr.Conflict
	if _, err := update(UpdateParams{Domain: ptr("tenant-b.example.com")}); !errors.As(err, &conflict) || conflict.Field != FieldDomain {
		t.Fatalf("taken domain: err = %v, want a conflict on domain", err)
	}

	entries := platformAuditRows(t, pg)
	var updates int
	for _, e := range entries {
		if e.action == "tenant_info_updated" {
			updates++
		}
	}
	if updates != 5 {
		t.Fatalf("tenant_info_updated entries = %d, want one per committed update", updates)
	}
}

// A host two tenants claimed when hosts were normalized is stored in the form
// it was given in. Any change to such a tenant's hosts brings every one of them
// into the form a request names it in, the ones it does not give included.
func TestUpdateBringsEveryStoredHostIntoForm(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	created, err := create(t, pg, auditlog.SystemPlatformActor, CreateParams{
		Name: "Dotted", Domain: "dotted.example.com", DefaultLocale: "en",
	})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	host := func(s string) sql.NullString { return sql.NullString{String: s, Valid: s != ""} }

	for _, tc := range []struct {
		name               string
		domain, admin, img string
		params             UpdateParams
		wantDomain         string
		wantAdmin, wantImg string
	}{
		{
			name:   "a host given exactly as it is stored",
			domain: "dotted.example.com.", admin: "console.dotted.example.com",
			params:     UpdateParams{Domain: ptr("dotted.example.com."), AdminDomain: ptr("Other.Dotted.example.com"), ImageDomain: ptr("")},
			wantDomain: "dotted.example.com", wantAdmin: "other.dotted.example.com",
		},
		{
			name:   "hosts the change does not give",
			domain: "Dotted.example.com.:3080", admin: "Console.Dotted.example.com.",
			params:     UpdateParams{ImageDomain: ptr("images.dotted.example.com")},
			wantDomain: "dotted.example.com:3080", wantAdmin: "console.dotted.example.com", wantImg: "images.dotted.example.com",
		},
		{
			name:   "hosts the tenant does not have",
			domain: "dotted.example.com", img: "Images.Dotted.example.com",
			params:     UpdateParams{Domain: ptr("dotted.example.com")},
			wantDomain: "dotted.example.com", wantImg: "images.dotted.example.com",
		},
		{
			name:   "a rename alone",
			domain: "Dotted.example.com.", img: "Images.Dotted.example.com.",
			params:     UpdateParams{Name: ptr("Renamed")},
			wantDomain: "Dotted.example.com.", wantImg: "Images.Dotted.example.com.",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := pg.DB.ExecContext(context.Background(),
				`UPDATE tenants SET domain = $2, admin_domain = $3, image_domain = $4 WHERE id = $1`,
				created.Tenant.ID, tc.domain, host(tc.admin), host(tc.img)); err != nil {
				t.Fatalf("store the hosts: %v", err)
			}
			tc.params.ID = created.Tenant.ID
			c, err := tc.params.Validate()
			if err != nil {
				t.Fatalf("Validate: %v", err)
			}
			var tenant dbmodels.Tenant
			if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
				tenant, err = Update(context.Background(), tx, nil, auditlog.SystemPlatformActor, c)
				return err
			}); err != nil {
				t.Fatalf("Update: %v", err)
			}
			if tenant.Domain != tc.wantDomain || tenant.AdminDomain != host(tc.wantAdmin) || tenant.ImageDomain != host(tc.wantImg) {
				t.Fatalf("hosts = %q, %+v, %+v, want %q, %q, %q",
					tenant.Domain, tenant.AdminDomain, tenant.ImageDomain, tc.wantDomain, tc.wantAdmin, tc.wantImg)
			}
		})
	}
}

func TestUpdateRefusesAHostAnotherTenantServes(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	for _, p := range []CreateParams{
		{Name: "Stored", Domain: "stored.example.com", AdminDomain: "console.stored.example.com", ImageDomain: "images.stored.example.com", DefaultLocale: "en"},
		{Name: "Implied", Domain: "implied.example.com", DefaultLocale: "en"},
		// Domains that are the admin.{domain} of a name no tenant has yet.
		{Name: "Prefixed", Domain: "admin.shop.example.com", DefaultLocale: "en"},
		{Name: "Prefixed own", Domain: "admin.target.example.com", DefaultLocale: "en"},
	} {
		if _, err := create(t, pg, auditlog.SystemPlatformActor, p); err != nil {
			t.Fatalf("Create %s: %v", p.Name, err)
		}
	}
	// The tenant every case changes, whose own console host has to be a name of
	// its own: admin.target.example.com is another tenant's domain.
	target, err := create(t, pg, auditlog.SystemPlatformActor, CreateParams{
		Name: "Target", Domain: "target.example.com", AdminDomain: "console.target.example.com", DefaultLocale: "en",
	})
	if err != nil {
		t.Fatalf("Create target: %v", err)
	}

	update := func(p UpdateParams) error {
		p.ID = target.Tenant.ID
		c, err := p.Validate()
		if err != nil {
			t.Fatalf("Validate: %v", err)
		}
		return inPlatformTx(t, pg, func(tx *sql.Tx) error {
			_, err := Update(context.Background(), tx, nil, auditlog.SystemPlatformActor, c)
			return err
		})
	}

	for _, tc := range []struct {
		name   string
		params UpdateParams
		field  string
	}{
		{name: "domain equal to a stored console host", params: UpdateParams{Domain: ptr("console.stored.example.com")}, field: FieldDomain},
		{name: "domain equal to an implied console host", params: UpdateParams{Domain: ptr("admin.implied.example.com")}, field: FieldDomain},
		{name: "admin domain equal to a domain", params: UpdateParams{AdminDomain: ptr("implied.example.com")}, field: FieldAdminDomain},
		{name: "admin domain equal to an implied console host", params: UpdateParams{AdminDomain: ptr("admin.implied.example.com")}, field: FieldAdminDomain},
		{name: "admin domain equal to its own domain", params: UpdateParams{AdminDomain: ptr("target.example.com")}, field: FieldAdminDomain},
		{name: "clearing the admin domain onto a domain", params: UpdateParams{AdminDomain: ptr("")}, field: FieldAdminDomain},
		{name: "a domain whose implied console host is a domain", params: UpdateParams{Domain: ptr("shop.example.com"), AdminDomain: ptr("")}, field: FieldAdminDomain},
		{name: "domain equal to an image host", params: UpdateParams{Domain: ptr("images.stored.example.com")}, field: FieldDomain},
		{name: "admin domain equal to an image host", params: UpdateParams{AdminDomain: ptr("images.stored.example.com")}, field: FieldAdminDomain},
		{name: "image domain equal to an image host", params: UpdateParams{ImageDomain: ptr("images.stored.example.com")}, field: FieldImageDomain},
		{name: "image domain equal to a domain", params: UpdateParams{ImageDomain: ptr("implied.example.com")}, field: FieldImageDomain},
		{name: "image domain equal to a console host", params: UpdateParams{ImageDomain: ptr("console.stored.example.com")}, field: FieldImageDomain},
		{name: "image domain equal to its own domain", params: UpdateParams{ImageDomain: ptr("target.example.com")}, field: FieldImageDomain},
		{name: "image domain equal to its own console host", params: UpdateParams{ImageDomain: ptr("console.target.example.com")}, field: FieldImageDomain},
		{name: "a domain moved onto its own image host", params: UpdateParams{Domain: ptr("images.target.example.com"), ImageDomain: ptr("images.target.example.com")}, field: FieldImageDomain},
		{name: "domain equal to a domain in another case and with a trailing dot", params: UpdateParams{Domain: ptr("Implied.Example.com.")}, field: FieldDomain},
		{name: "admin domain equal to an implied console host in another case", params: UpdateParams{AdminDomain: ptr("ADMIN.implied.example.com")}, field: FieldAdminDomain},
		{name: "image domain equal to an image host in another case", params: UpdateParams{ImageDomain: ptr("Images.Stored.Example.com")}, field: FieldImageDomain},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := update(tc.params)
			var conflict *fielderr.Conflict
			if !errors.As(err, &conflict) {
				t.Fatalf("err = %v, want *fielderr.Conflict", err)
			}
			if conflict.Field != tc.field {
				t.Fatalf("field = %q, want %q", conflict.Field, tc.field)
			}
		})
	}

	// Its own hosts are not another tenant's: storing the console host its new
	// domain would imply anyway is a change, not a collision.
	if err := update(UpdateParams{Domain: ptr("moved.example.com"), AdminDomain: ptr("admin.moved.example.com")}); err != nil {
		t.Fatalf("store the implied console host: %v", err)
	}
	if err := update(UpdateParams{AdminDomain: ptr("")}); err != nil {
		t.Fatalf("clear the admin domain back to the same host: %v", err)
	}
	// A rename moves no host name, so it is not judged by them.
	if err := update(UpdateParams{Name: ptr("Renamed")}); err != nil {
		t.Fatalf("rename: %v", err)
	}
}

func TestRenameKeepsTheHostsAConcurrentUpdateWrites(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	ctx := context.Background()
	created, err := create(t, pg, auditlog.SystemPlatformActor, CreateParams{
		Name: "Tenant A", Domain: "tenant-a.example.com", DefaultLocale: "en",
	})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	validate := func(p UpdateParams) Change {
		t.Helper()
		p.ID = created.Tenant.ID
		c, err := p.Validate()
		if err != nil {
			t.Fatalf("Validate: %v", err)
		}
		return c
	}
	db := pg.OpenPlatformDB(t)

	// The domain change holds its transaction open while the rename starts.
	move, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer move.Rollback() //nolint:errcheck
	if _, err := Update(ctx, move, nil, auditlog.SystemPlatformActor, validate(UpdateParams{Domain: ptr("moved.example.com")})); err != nil {
		t.Fatalf("move: %v", err)
	}

	rename := validate(UpdateParams{Name: ptr("Renamed")})
	renamed := make(chan error, 1)
	go func() {
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			renamed <- err
			return
		}
		defer tx.Rollback() //nolint:errcheck
		if _, err := Update(ctx, tx, nil, auditlog.SystemPlatformActor, rename); err != nil {
			renamed <- err
			return
		}
		renamed <- tx.Commit()
	}()

	testutil.WaitForBlockedCall(t, pg.DB, renamed)
	if err := move.Commit(); err != nil {
		t.Fatalf("Commit move: %v", err)
	}
	if err := <-renamed; err != nil {
		t.Fatalf("rename: %v", err)
	}

	tenant, err := GetByID(ctx, dbmodels.New(pg.DB), created.Tenant.ID)
	if err != nil {
		t.Fatalf("GetByID: %v", err)
	}
	if tenant.Name != "Renamed" || tenant.Domain != "moved.example.com" {
		t.Fatalf("tenant = %q on %q, want the rename on the moved domain", tenant.Name, tenant.Domain)
	}
}

// storefrontDrops reads the tags of every cache invalidation recorded for
// tenantID, oldest first.
func storefrontDrops(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID) [][]string {
	t.Helper()
	rows, err := pg.DB.QueryContext(context.Background(), `
		SELECT payload FROM outbox_events
		WHERE tenant_id = $1 AND event_type = $2
		ORDER BY id`, tenantID, outbox.EventTypeNextCacheRevalidation)
	if err != nil {
		t.Fatalf("read outbox_events: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var drops [][]string
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			t.Fatalf("scan outbox_events: %v", err)
		}
		var payload outbox.NextCacheRevalidationPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			t.Fatalf("decode payload %s: %v", raw, err)
		}
		drops = append(drops, payload.Tags)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read outbox_events: %v", err)
	}
	return drops
}

func TestHostChangesRecordTheStorefrontDrop(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	seeded := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	update := func(p UpdateParams) {
		t.Helper()
		p.ID = seeded.ID
		c, err := p.Validate()
		if err != nil {
			t.Fatalf("Validate: %v", err)
		}
		if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
			_, err := Update(context.Background(), tx, nil, auditlog.SystemPlatformActor, c)
			return err
		}); err != nil {
			t.Fatalf("Update: %v", err)
		}
	}
	want := slices.Sorted(slices.Values(hostCacheTags(seeded.ID)))

	steps := []struct {
		name   string
		params UpdateParams
		drops  bool
	}{
		{name: "rename", params: UpdateParams{Name: ptr("Renamed")}},
		{name: "set the image domain", params: UpdateParams{ImageDomain: ptr("images.tenant-a.example.com")}, drops: true},
		{name: "change the image domain", params: UpdateParams{ImageDomain: ptr("img.tenant-a.example.com")}, drops: true},
		{name: "clear the image domain", params: UpdateParams{ImageDomain: ptr("")}, drops: true},
		{name: "move the domain", params: UpdateParams{Domain: ptr("moved.example.com")}, drops: true},
		{name: "set the admin domain", params: UpdateParams{AdminDomain: ptr("console.example.net")}, drops: true},
		{name: "clear the admin domain", params: UpdateParams{AdminDomain: ptr("")}, drops: true},
		{name: "write the hosts the tenant has", params: UpdateParams{Name: ptr("Renamed again"), Domain: ptr("moved.example.com"), AdminDomain: ptr("")}},
	}
	recorded := 0
	for _, step := range steps {
		update(step.params)
		drops := storefrontDrops(t, pg, seeded.ID)
		if !step.drops {
			if len(drops) != recorded {
				t.Fatalf("%s: %d drops recorded, want none", step.name, len(drops)-recorded)
			}
			continue
		}
		if len(drops) != recorded+1 {
			t.Fatalf("%s: %d drops recorded, want one", step.name, len(drops)-recorded)
		}
		recorded++
		if got := slices.Sorted(slices.Values(drops[recorded-1])); !slices.Equal(got, want) {
			t.Fatalf("%s: tags = %v, want %v", step.name, got, want)
		}
	}

	// The drop is recorded in the update's transaction, so a rollback takes
	// it with the move.
	c, err := UpdateParams{ID: seeded.ID, Domain: ptr("rolled-back.example.com")}.Validate()
	if err != nil {
		t.Fatalf("Validate: %v", err)
	}
	tx, err := pg.OpenPlatformDB(t).BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	if _, err := Update(context.Background(), tx, nil, auditlog.SystemPlatformActor, c); err != nil {
		t.Fatalf("Update: %v", err)
	}
	if err := tx.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	if drops := storefrontDrops(t, pg, seeded.ID); len(drops) != recorded {
		t.Fatalf("after a rollback: %d drops, want %d", len(drops), recorded)
	}
}

func TestSuspendAndResumeFileTheirEntries(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	seeded := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")

	for _, step := range []struct {
		change func(context.Context, *sql.Tx, *slog.Logger, auditlog.PlatformActor, uuid.UUID) (dbmodels.Tenant, error)
		status string
	}{
		{change: Suspend, status: tenantstatus.Suspended},
		{change: Resume, status: tenantstatus.Active},
	} {
		var tenant dbmodels.Tenant
		if err := inPlatformTx(t, pg, func(tx *sql.Tx) (err error) {
			tenant, err = step.change(context.Background(), tx, nil, auditlog.SystemPlatformActor, seeded.ID)
			return err
		}); err != nil {
			t.Fatalf("change to %s: %v", step.status, err)
		}
		if tenant.Status != step.status {
			t.Fatalf("status = %q, want %q", tenant.Status, step.status)
		}
	}
	if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := Suspend(context.Background(), tx, nil, auditlog.SystemPlatformActor, uuid.Must(uuid.NewV7()))
		return err
	}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown tenant: err = %v, want ErrNotFound", err)
	}

	entries := platformAuditRows(t, pg)
	if len(entries) != 2 || entries[0].action != "tenant_suspended" || entries[1].action != "tenant_resumed" {
		t.Fatalf("audit entries = %+v, want tenant_suspended then tenant_resumed", entries)
	}
	for _, e := range entries {
		if e.targetID != seeded.ID.String() || e.actorRole != auditlog.RoleSystem {
			t.Fatalf("audit entry = %+v, want the tenant under the system actor", e)
		}
	}
}

func TestSuspendAndResumeRecordTheStorefrontDrop(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	seeded := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	want := slices.Sorted(slices.Values(hostCacheTags(seeded.ID)))

	for i, step := range []struct {
		name   string
		change func(context.Context, *sql.Tx, *slog.Logger, auditlog.PlatformActor, uuid.UUID) (dbmodels.Tenant, error)
	}{
		{name: "suspend", change: Suspend},
		{name: "resume", change: Resume},
	} {
		if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
			_, err := step.change(context.Background(), tx, nil, auditlog.SystemPlatformActor, seeded.ID)
			return err
		}); err != nil {
			t.Fatalf("%s: %v", step.name, err)
		}
		drops := storefrontDrops(t, pg, seeded.ID)
		if len(drops) != i+1 {
			t.Fatalf("%s: %d drops recorded, want one", step.name, len(drops)-i)
		}
		if got := slices.Sorted(slices.Values(drops[i])); !slices.Equal(got, want) {
			t.Fatalf("%s: tags = %v, want %v", step.name, got, want)
		}
	}

	// The drop is recorded in the status change's transaction, so a rollback
	// takes it with the change.
	tx, err := pg.OpenPlatformDB(t).BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	if _, err := Suspend(context.Background(), tx, nil, auditlog.SystemPlatformActor, seeded.ID); err != nil {
		t.Fatalf("Suspend: %v", err)
	}
	if err := tx.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	if drops := storefrontDrops(t, pg, seeded.ID); len(drops) != 2 {
		t.Fatalf("after a rollback: %d drops, want 2", len(drops))
	}
}

func TestInvitationChangesFileTheirEntries(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	ctx := context.Background()

	var invited tenantmembers.Invited
	if err := inPlatformTx(t, pg, func(tx *sql.Tx) (err error) {
		invited, err = Invite(ctx, tx, nil, auditlog.SystemPlatformActor, tenantmembers.InviteParams{TenantID: tenant.ID, Email: "owner@tenant-a.example.com"})
		return err
	}); err != nil {
		t.Fatalf("Invite: %v", err)
	}
	target := tenantmembers.InvitationParams{TenantID: tenant.ID, InvitationID: invited.Invitation.ID}
	if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := ResendInvitation(ctx, tx, nil, auditlog.SystemPlatformActor, tenantmembers.ResendParams{TenantID: target.TenantID, InvitationID: target.InvitationID})
		return err
	}); err != nil {
		t.Fatalf("ResendInvitation: %v", err)
	}
	if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := CancelInvitation(ctx, tx, nil, auditlog.SystemPlatformActor, target)
		return err
	}); err != nil {
		t.Fatalf("CancelInvitation: %v", err)
	}

	var mails int
	if err := pg.DB.QueryRowContext(ctx, `SELECT count(*) FROM outbox_events WHERE tenant_id = $1`, tenant.ID).Scan(&mails); err != nil {
		t.Fatalf("count outbox_events: %v", err)
	}
	if mails != 2 {
		t.Fatalf("queued mails = %d, want one for the invitation and one for the resend", mails)
	}
	var actions []string
	for _, e := range platformAuditRows(t, pg) {
		if e.targetID != invited.Invitation.ID.String() {
			t.Fatalf("audit entry = %+v, want it to name the invitation", e)
		}
		actions = append(actions, e.action)
	}
	if got := strings.Join(actions, ","); got != "tenant_admin_invited,tenant_admin_invite_resent,tenant_admin_invite_canceled" {
		t.Fatalf("audit actions = %s", got)
	}
}

func TestMemberChangesFileTheirEntries(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	operator := pg.SeedPlatformOperator(t, "PLATOPS01", "operator@platform.example.com", "Operator")
	actor := auditlog.PlatformActor{UserID: operator.ID, Role: operator.Role, ClientIP: "203.0.113.10"}
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	reader := pg.SeedProvenEndUser(t, tenant.ID, "READER000001", "reader@tenant-a.example.com", "Reader")
	ctx := context.Background()

	if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := AddMember(ctx, tx, nil, actor, tenantmembers.AddParams{TenantID: tenant.ID, UserID: reader.ID, Role: auth.RoleTenantEditor})
		return err
	}); err != nil {
		t.Fatalf("AddMember: %v", err)
	}
	if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := UpdateMemberRole(ctx, tx, nil, actor, tenantmembers.UpdateRoleParams{TenantID: tenant.ID, UserID: reader.ID, Role: auth.RoleTenantAdmin})
		return err
	}); err != nil {
		t.Fatalf("UpdateMemberRole: %v", err)
	}
	if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := RemoveMember(ctx, tx, nil, actor, tenantmembers.RemoveParams{TenantID: tenant.ID, UserID: reader.ID})
		return err
	}); err != nil {
		t.Fatalf("RemoveMember: %v", err)
	}

	var actions []string
	for _, e := range platformAuditRows(t, pg) {
		if e.targetID != reader.ID.String() {
			t.Fatalf("audit entry = %+v, want it to name the user", e)
		}
		if e.actorUserID.UUID != operator.ID || e.actorRole != operator.Role || e.clientIP.String != "203.0.113.10" {
			t.Fatalf("audit entry = %+v, want it filed under the operator", e)
		}
		actions = append(actions, e.action)
	}
	if got := strings.Join(actions, ","); got != "tenant_member_added,tenant_member_role_updated,tenant_member_removed" {
		t.Fatalf("audit actions = %s", got)
	}
}

// A role change whose entry cannot be written does not land either: an actor
// naming no operator is refused by the entry's foreign key.
func TestMemberChangeIsNotCommittedWithoutItsEntry(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	reader := pg.SeedEndUser(t, tenant.ID, "READER000001", "reader@tenant-a.example.com", "Reader")
	unknown := auditlog.PlatformActor{UserID: uuid.Must(uuid.NewV7()), Role: auth.RolePlatformOperator}

	err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := AddMember(context.Background(), tx, nil, unknown, tenantmembers.AddParams{TenantID: tenant.ID, UserPublicID: reader.PublicID, Role: auth.RoleTenantAdmin})
		return err
	})
	if err == nil {
		t.Fatal("AddMember succeeded with an entry that cannot be written")
	}

	var roles int
	if err := pg.DB.QueryRowContext(context.Background(), `SELECT count(*) FROM tenant_user_roles WHERE user_id = $1`, reader.ID).Scan(&roles); err != nil {
		t.Fatalf("count roles: %v", err)
	}
	if roles != 0 {
		t.Fatalf("roles = %d, want the role rolled back with the entry", roles)
	}
}

// The entry for a created account names the user and nothing that could carry
// its password.
func TestCreateAccountFilesAnEntryWithoutThePassword(t *testing.T) {
	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	tenant := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	const password = "never-in-the-audit-log"

	var member tenantmembers.Member
	if err := inPlatformTx(t, pg, func(tx *sql.Tx) (err error) {
		member, err = CreateAccount(context.Background(), tx, nil, auditlog.SystemPlatformActor, tenantmembers.AccountParams{
			TenantID: tenant.ID, Email: "owner@tenant-a.example.com", Name: "Owner", Password: password, Role: auth.RoleTenantAdmin,
		})
		return err
	}); err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}

	entries := platformAuditRows(t, pg)
	if len(entries) != 1 || entries[0].action != "tenant_member_created" || entries[0].targetID != member.UserID.String() {
		t.Fatalf("audit entries = %+v, want one tenant_member_created naming the user", entries)
	}
	var leaked int
	if err := pg.DB.QueryRowContext(context.Background(),
		`SELECT count(*) FROM platform_audit_logs WHERE row_to_json(platform_audit_logs)::text LIKE '%' || $1 || '%'`, password,
	).Scan(&leaked); err != nil {
		t.Fatalf("search platform_audit_logs: %v", err)
	}
	if leaked != 0 {
		t.Fatal("the password is in platform_audit_logs")
	}
}

// A tenant is deleted only once it is suspended and the operator has typed its
// name: the request marks it for the worker, answers it as deleting, and files
// the entry with what the entry keeps of the tenant. From then on it cannot be
// resumed, by this release or by a write that skips the check, and asking again
// changes nothing.
func TestDeleteMarksASuspendedTenantConfirmedByItsName(t *testing.T) {
	pg := testutil.StartIsolatedPostgres(t)
	t.Parallel()
	ctx := context.Background()
	seeded := pg.SeedTenant(t, "TENANTAAAAAA", "tenant-a.example.com", "Tenant A")
	deleteTenant := func(name string) (dbmodels.Tenant, error) {
		var tenant dbmodels.Tenant
		err := inPlatformTx(t, pg, func(tx *sql.Tx) (err error) {
			tenant, err = Delete(ctx, tx, nil, auditlog.SystemPlatformActor, seeded.ID, name)
			return err
		})
		return tenant, err
	}

	if _, err := deleteTenant("Tenant A"); !errors.Is(err, ErrNotSuspended) {
		t.Fatalf("deleting an active tenant: err = %v, want ErrNotSuspended", err)
	}
	if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := Suspend(ctx, tx, nil, auditlog.SystemPlatformActor, seeded.ID)
		return err
	}); err != nil {
		t.Fatalf("Suspend: %v", err)
	}
	for _, name := range []string{"", "tenant a", "Tenant A ", "TENANTAAAAAA"} {
		_, err := deleteTenant(name)
		var invalid *fielderr.Invalid
		if !errors.As(err, &invalid) || invalid.Field != FieldName || !errors.Is(err, ErrNameMismatch) {
			t.Fatalf("deleting with name %q: err = %v, want ErrNameMismatch on %s", name, err, FieldName)
		}
	}

	marked, err := deleteTenant("Tenant A")
	if err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if got := tenantstatus.Of(marked); got != tenantstatus.Deleting {
		t.Fatalf("status = %q, want %q", got, tenantstatus.Deleting)
	}
	if !tenantstatus.IsSuspended(marked) {
		t.Fatal("a deleting tenant is not refused as suspended")
	}
	again, err := deleteTenant("Tenant A")
	if err != nil {
		t.Fatalf("Delete again: %v", err)
	}
	if !again.DeletionRequestedAt.Time.Equal(marked.DeletionRequestedAt.Time) {
		t.Fatalf("asking again moved the request from %s to %s", marked.DeletionRequestedAt.Time, again.DeletionRequestedAt.Time)
	}

	if err := inPlatformTx(t, pg, func(tx *sql.Tx) error {
		_, err := Resume(ctx, tx, nil, auditlog.SystemPlatformActor, seeded.ID)
		return err
	}); !errors.Is(err, ErrDeleting) {
		t.Fatalf("resuming a deleting tenant: err = %v, want ErrDeleting", err)
	}
	// The previous release's resume writes the status without reading the
	// mark, and the constraint is what refuses it.
	if _, err := pg.OpenPlatformDB(t).ExecContext(ctx, `UPDATE tenants SET status = 'active' WHERE id = $1`, seeded.ID); err == nil {
		t.Fatal("a deleting tenant was made active by a write that skipped the check")
	}

	var actions []string
	var name, domain, adminDomain, publicID string
	rows, err := pg.DB.QueryContext(ctx, `
		SELECT action, COALESCE(tenant_name, ''), COALESCE(tenant_domain, ''), COALESCE(tenant_admin_domain, ''), COALESCE(tenant_public_id, '')
		FROM platform_audit_logs WHERE target_id = $1 ORDER BY created_at, id
	`, seeded.ID.String())
	if err != nil {
		t.Fatalf("read the entries: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	for rows.Next() {
		var action string
		if err := rows.Scan(&action, &name, &domain, &adminDomain, &publicID); err != nil {
			t.Fatalf("scan an entry: %v", err)
		}
		actions = append(actions, action)
	}
	if want := []string{"tenant_suspended", "tenant_deletion_requested"}; !slices.Equal(actions, want) {
		t.Fatalf("entries = %v, want %v", actions, want)
	}
	if name != "Tenant A" || domain != "tenant-a.example.com" || adminDomain != "admin-tenant-a.example.com" || publicID != "TENANTAAAAAA" {
		t.Fatalf("the request kept %q %q %q %q, want the tenant's name, domain, console host, and public ID", name, domain, adminDomain, publicID)
	}
}

// Sole reads the install's only tenant, and reports none once a second one
// exists.
func TestSoleReadsTheOnlyTenant(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	q := dbmodels.New(pg.DB)

	if _, ok, err := Sole(context.Background(), q); err != nil || ok {
		t.Fatalf("Sole with no tenant = (%v, %v), want (false, nil)", ok, err)
	}
	seeded := pg.SeedTenant(t, "TENANTONLY01", "only.example.com", "Only")
	tenant, ok, err := Sole(context.Background(), q)
	if err != nil || !ok || tenant.ID != seeded.ID {
		t.Fatalf("Sole with one tenant = (%s, %v, %v), want (%s, true, nil)", tenant.PublicID, ok, err, seeded.PublicID)
	}
	pg.SeedTenant(t, "TENANTOTHER1", "other.example.com", "Other")
	if _, ok, err := Sole(context.Background(), q); err != nil || ok {
		t.Fatalf("Sole with two tenants = (%v, %v), want (false, nil)", ok, err)
	}
}
