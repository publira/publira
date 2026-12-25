package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/platformtenants"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/tenantstatus"
)

var tenantGroup = commandGroup{
	name:    "tenant",
	summary: "Create and manage a tenant, its members, and its administrators",
	commands: []command{
		{
			name:    "create",
			summary: "Create a tenant with its default creator roles, and invite its first administrators",
			setup:   setupTenantCreate,
		},
		{
			name:    "list",
			summary: "Print every tenant, or those a name or a domain matches, newest first",
			setup:   setupTenantList,
		},
		{
			name:    "show",
			summary: "Print a tenant",
			setup:   setupTenantShow,
		},
		{
			name:    "update",
			summary: "Change a tenant's name or domains",
			setup:   setupTenantUpdate,
		},
		{
			name:    "suspend",
			summary: "Stop serving a tenant",
			setup: func(f *commandFlags) func(context.Context, *commandEnv) error {
				return setupTenantStatus(f, platformtenants.Suspend, "Suspended")
			},
		},
		{
			name:    "resume",
			summary: "Serve a suspended tenant again",
			setup: func(f *commandFlags) func(context.Context, *commandEnv) error {
				return setupTenantStatus(f, platformtenants.Resume, "Resumed")
			},
		},
		{
			name:    "delete",
			summary: "Have the worker erase a suspended tenant and everything the install keeps for it",
			setup:   setupTenantDelete,
		},
		{
			name:    "enable-password-sign-in",
			summary: "Turn the password sign-in to a tenant's console back on, for a tenant whose Google or Microsoft signs no one in",
			setup:   setupTenantEnablePasswordSignIn,
		},
	},
	groups: []commandGroup{tenantMemberGroup, tenantInviteGroup, tenantAdminGroup},
}

// tenantFlags names the flag each refused field is given through. Every
// command takes its tenant as --tenant, whichever field the package calls it.
var tenantFlags = map[string]string{
	platformtenants.FieldTenant:             "--tenant",
	platformtenants.FieldPublicID:           "--tenant",
	platformtenants.FieldName:               "--name",
	platformtenants.FieldDomain:             "--domain",
	platformtenants.FieldAdminDomain:        "--admin-domain",
	platformtenants.FieldImageDomain:        "--image-domain",
	platformtenants.FieldDefaultLocale:      "--default-locale",
	platformtenants.FieldSupportedLocales:   "--supported-locale",
	platformtenants.FieldTimezone:           "--timezone",
	platformtenants.FieldInitialAdminEmails: "--initial-admin-email",
	tenantmembers.FieldUserPublicID:         "--user",
	tenantmembers.FieldEmail:                "--email",
	tenantmembers.FieldRole:                 "--role",
	tenantmembers.FieldPassword:             "--password-stdin",
	tenantmembers.FieldInvitationID:         "--id",
}

// tenantError names the flag behind what the tenant packages refused.
func tenantError(err error) error {
	if flag := tenantFlags[fielderr.Field(err)]; flag != "" {
		return fmt.Errorf("%s: %w", flag, err)
	}
	switch {
	case errors.Is(err, platformtenants.ErrNoChange):
		return fmt.Errorf("--name, --domain, --admin-domain, or --image-domain: %w", err)
	case errors.Is(err, tenantmembers.ErrUserOrEmailRequired), errors.Is(err, tenantmembers.ErrUserAndEmailBothSet):
		return fmt.Errorf("--user or --email: %w", err)
	}
	return err
}

// tenantFlag declares --tenant, which names a tenant by public ID or domain.
func tenantFlag(f *commandFlags) *string {
	return f.String("tenant", "", "the tenant, by public ID or domain")
}

// errCommit marks the error of a commit that failed, after which nothing fn
// wrote was kept.
var errCommit = errors.New("commit")

// uncreatedAccount is the error of a commit that failed after an account and
// its password were printed. PostgreSQL answering the commit with an error
// rolled the transaction back, so the account was not created; any other
// failure, such as a connection lost while the answer was on its way, may
// follow a commit that went through, so it says only that the account could
// not be confirmed, and how to look for it.
func uncreatedAccount(err error, account, lookUp string) error {
	if _, ok := errors.AsType[*pgconn.PgError](err); ok {
		return fmt.Errorf("%w; the %s was not created", err, account)
	}
	return fmt.Errorf("%w; the %s may have been created: %s", err, account, lookUp)
}

// inTenant runs fn in one transaction on the tenant ref names, commits what fn
// wrote once it returns nil, and only then prints what fn returned, so stdout
// never reports a change that was rolled back.
func (e *commandEnv) inTenant(ctx context.Context, ref string, fn func(tx *sql.Tx, tenant dbmodels.Tenant) (string, error)) error {
	db, err := e.openPlatformDB()
	if err != nil {
		return err
	}
	defer db.Close() //nolint:errcheck
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck

	tenant, err := platformtenants.Find(ctx, dbmodels.New(tx), ref)
	if err != nil {
		return tenantError(err)
	}
	out, err := fn(tx, tenant)
	if err != nil {
		return tenantError(err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("%w: %w", errCommit, err)
	}
	_, err = io.WriteString(e.stdout, out)
	return err
}

func setupTenantCreate(f *commandFlags) func(context.Context, *commandEnv) error {
	var params platformtenants.CreateParams
	f.StringVar(&params.Name, "name", "", "the tenant's name")
	f.StringVar(&params.Domain, "domain", "", "the host the tenant's site is served on")
	f.StringVar(&params.AdminDomain, "admin-domain", "", "the host the tenant's console is served on, if not the default one")
	f.StringVar(&params.ImageDomain, "image-domain", "", "the host the tenant's storefront images are served on, if not its domain")
	f.StringVar(&params.DefaultLocale, "default-locale", "", "the tenant's language, one of "+strings.Join(locale.Supported, ", "))
	f.Func("supported-locale", "a language the tenant's site offers, --default-locale among them; repeat for several, or leave out to offer --default-locale alone", func(code string) error {
		params.SupportedLocales = append(params.SupportedLocales, code)
		return nil
	})
	f.StringVar(&params.Timezone, "timezone", "", "the IANA time zone the tenant starts on, if not the platform's default")
	f.Func("initial-admin-email", "an address to invite as the tenant's administrator; repeat for several", func(email string) error {
		params.InitialAdminEmails = append(params.InitialAdminEmails, email)
		return nil
	})

	return func(ctx context.Context, env *commandEnv) error {
		creation, err := params.Validate()
		if err != nil {
			return tenantError(err)
		}

		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return fmt.Errorf("begin: %w", err)
		}
		defer tx.Rollback() //nolint:errcheck

		created, err := platformtenants.Create(ctx, tx, env.logger, auditlog.SystemPlatformActor, creation, nil)
		if err != nil {
			return tenantError(err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit: %w", err)
		}

		var out strings.Builder
		fmt.Fprintf(&out, "Created tenant %s for %s\n", created.Tenant.PublicID, created.Tenant.Domain)
		for _, invitation := range created.Invitations {
			fmt.Fprintf(&out, "Queued an invitation for %s\n", invitation.Email)
		}
		_, err = io.WriteString(env.stdout, out.String())
		return err
	}
}

// The values tenant list takes for --format.
const (
	listAsTable = "table"
	listAsJSON  = "json"
)

// listedTenant is a tenant as tenant list prints it in JSON. Scripts read it,
// so a field is added to it and never renamed or removed.
type listedTenant struct {
	PublicID string `json:"public_id"`
	Name     string `json:"name"`
	Status   string `json:"status"`
	Domain   string `json:"domain"`
	// AdminDomain and ImageDomain are null for a tenant on the default host.
	AdminDomain      *string  `json:"admin_domain"`
	ImageDomain      *string  `json:"image_domain"`
	Timezone         string   `json:"timezone"`
	DefaultLocale    string   `json:"default_locale"`
	SupportedLocales []string `json:"supported_locales"`
	CreatedAt        string   `json:"created_at"`
}

func setupTenantList(f *commandFlags) func(context.Context, *commandEnv) error {
	var filter platformtenants.ListFilter
	f.StringVar(&filter.Name, "name", "", "only the tenants whose name contains this, in any letter case")
	f.StringVar(&filter.Domain, "domain", "", "only the tenants whose domain contains this, in any letter case")
	format := f.String("format", listAsTable, "how to print them: "+listAsTable+", or "+listAsJSON+" for an array with one object per tenant, empty when none matches")
	return func(ctx context.Context, env *commandEnv) error {
		if *format != listAsTable && *format != listAsJSON {
			return fmt.Errorf("--format: must be %s or %s", listAsTable, listAsJSON)
		}
		// A script whose variable is unset gives a blank filter, which would
		// otherwise match every tenant.
		given := f.given()
		if given["name"] && strings.TrimSpace(filter.Name) == "" {
			return errors.New("--name: must not be blank")
		}
		if given["domain"] && strings.TrimSpace(filter.Domain) == "" {
			return errors.New("--domain: must not be blank")
		}

		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		tenants, err := platformtenants.List(ctx, dbmodels.New(db), filter)
		if err != nil {
			return err
		}
		if *format == listAsJSON {
			return printTenantsJSON(env.stdout, tenants)
		}
		var b strings.Builder
		b.WriteString("PUBLIC ID\tDOMAIN\tNAME\tSTATUS\tCREATED\n")
		for _, t := range tenants {
			fmt.Fprintf(&b, "%s\t%s\t%s\t%s\t%s\n", t.PublicID, t.Domain, t.Name, tenantstatus.Of(t), formatTime(t.CreatedAt))
		}
		return printTable(env.stdout, b.String())
	}
}

func printTenantsJSON(w io.Writer, tenants []dbmodels.Tenant) error {
	listed := make([]listedTenant, len(tenants))
	for i, t := range tenants {
		listed[i] = listedTenant{
			PublicID:         t.PublicID,
			Name:             t.Name,
			Status:           tenantstatus.Of(t),
			Domain:           t.Domain,
			AdminDomain:      nullable(t.AdminDomain),
			ImageDomain:      nullable(t.ImageDomain),
			Timezone:         t.Timezone,
			DefaultLocale:    t.DefaultLocale,
			SupportedLocales: t.SupportedLocales,
			CreatedAt:        formatTime(t.CreatedAt),
		}
	}
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	return enc.Encode(listed)
}

func nullable(s sql.NullString) *string {
	if !s.Valid {
		return nil
	}
	return &s.String
}

func setupTenantShow(f *commandFlags) func(context.Context, *commandEnv) error {
	ref := tenantFlag(f)
	return func(ctx context.Context, env *commandEnv) error {
		return env.inTenant(ctx, *ref, func(_ *sql.Tx, tenant dbmodels.Tenant) (string, error) {
			adminDomain := "admin." + tenant.Domain + " (default)"
			if tenant.AdminDomain.Valid {
				adminDomain = tenant.AdminDomain.String
			}
			imageDomain := tenant.Domain + " (default)"
			if tenant.ImageDomain.Valid {
				imageDomain = tenant.ImageDomain.String
			}
			var b strings.Builder
			fmt.Fprintf(&b, "Public ID:\t%s\n", tenant.PublicID)
			fmt.Fprintf(&b, "Name:\t%s\n", tenant.Name)
			fmt.Fprintf(&b, "Status:\t%s\n", tenantstatus.Of(tenant))
			fmt.Fprintf(&b, "Domain:\t%s\n", tenant.Domain)
			fmt.Fprintf(&b, "Admin domain:\t%s\n", adminDomain)
			fmt.Fprintf(&b, "Image domain:\t%s\n", imageDomain)
			fmt.Fprintf(&b, "Time zone:\t%s\n", tenant.Timezone)
			fmt.Fprintf(&b, "Default locale:\t%s\n", tenant.DefaultLocale)
			fmt.Fprintf(&b, "Supported locales:\t%s\n", strings.Join(tenant.SupportedLocales, ", "))
			fmt.Fprintf(&b, "Created:\t%s\n", formatTime(tenant.CreatedAt))
			return formatTable(b.String())
		})
	}
}

func setupTenantUpdate(f *commandFlags) func(context.Context, *commandEnv) error {
	ref := tenantFlag(f)
	name := f.String("name", "", "the tenant's new name")
	domain := f.String("domain", "", "the new host the tenant's site is served on")
	adminDomain := f.String("admin-domain", "", `the new host the tenant's console is served on; "" goes back to the default one`)
	imageDomain := f.String("image-domain", "", `the new host the tenant's storefront images are served on; "" goes back to its domain`)
	return func(ctx context.Context, env *commandEnv) error {
		// Only a flag given changes anything, so a --admin-domain or
		// --image-domain left out keeps the tenant's while "" clears it.
		var params platformtenants.UpdateParams
		f.Visit(func(fl *flag.Flag) {
			switch fl.Name {
			case "name":
				params.Name = name
			case "domain":
				params.Domain = domain
			case "admin-domain":
				params.AdminDomain = adminDomain
			case "image-domain":
				params.ImageDomain = imageDomain
			}
		})

		return env.inTenant(ctx, *ref, func(tx *sql.Tx, tenant dbmodels.Tenant) (string, error) {
			params.ID = tenant.ID
			change, err := params.Validate()
			if err != nil {
				return "", err
			}
			updated, err := platformtenants.Update(ctx, tx, env.logger, auditlog.SystemPlatformActor, change)
			if err != nil {
				return "", err
			}
			return fmt.Sprintf("Updated tenant %s for %s\n", updated.PublicID, updated.Domain), nil
		})
	}
}

type tenantStatusChange func(context.Context, *sql.Tx, *slog.Logger, auditlog.PlatformActor, uuid.UUID) (dbmodels.Tenant, error)

func setupTenantStatus(f *commandFlags, change tenantStatusChange, done string) func(context.Context, *commandEnv) error {
	ref := tenantFlag(f)
	return func(ctx context.Context, env *commandEnv) error {
		return env.inTenant(ctx, *ref, func(tx *sql.Tx, tenant dbmodels.Tenant) (string, error) {
			changed, err := change(ctx, tx, env.logger, auditlog.SystemPlatformActor, tenant.ID)
			if err != nil {
				return "", err
			}
			return fmt.Sprintf("%s tenant %s for %s\n", done, changed.PublicID, changed.Domain), nil
		})
	}
}

// setupTenantDelete marks the tenant for deletion and returns: the worker's
// erase-tenants job does the erasing, so the command neither waits for it nor
// needs the bucket, the search engine, or the cache.
func setupTenantDelete(f *commandFlags) func(context.Context, *commandEnv) error {
	ref := tenantFlag(f)
	name := f.String("name", "", "the tenant's name, exactly as it is saved, to confirm which tenant is deleted")
	return func(ctx context.Context, env *commandEnv) error {
		return env.inTenant(ctx, *ref, func(tx *sql.Tx, tenant dbmodels.Tenant) (string, error) {
			marked, err := platformtenants.Delete(ctx, tx, env.logger, auditlog.SystemPlatformActor, tenant.ID, *name)
			if err != nil {
				return "", err
			}
			return fmt.Sprintf("Marked tenant %s for %s for deletion; the worker erases it next\n", marked.PublicID, marked.Domain), nil
		})
	}
}

func setupTenantEnablePasswordSignIn(f *commandFlags) func(context.Context, *commandEnv) error {
	ref := tenantFlag(f)
	return func(ctx context.Context, env *commandEnv) error {
		return env.inTenant(ctx, *ref, func(tx *sql.Tx, tenant dbmodels.Tenant) (string, error) {
			changed, err := platformtenants.EnableConsolePasswordSignIn(ctx, tx, env.logger, auditlog.SystemPlatformActor, tenant)
			if err != nil {
				return "", err
			}
			if !changed {
				return fmt.Sprintf("The password sign-in to the console of tenant %s is on already\n", tenant.PublicID), nil
			}
			return fmt.Sprintf("Turned the password sign-in to the console of tenant %s on\n", tenant.PublicID), nil
		})
	}
}

// printTable aligns the tab-separated cells of lines into columns on w.
func printTable(w io.Writer, lines string) error {
	tw := tabwriter.NewWriter(w, 0, 0, 2, ' ', 0)
	if _, err := io.WriteString(tw, lines); err != nil {
		return err
	}
	return tw.Flush()
}

// formatTable is printTable into a string.
func formatTable(lines string) (string, error) {
	var b strings.Builder
	err := printTable(&b, lines)
	return b.String(), err
}

func formatTime(t time.Time) string {
	return t.UTC().Format(time.RFC3339)
}
