package platformtenants

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/consolesignin"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/tenantstatus"
)

// FieldTenant is the field [Find] refuses: a tenant named by public ID or by
// domain, which only publiractl accepts.
const FieldTenant = "tenant"

var (
	ErrNotFound         = errors.New("tenant not found")
	ErrPublicIDRequired = errors.New("public_id is required")
	ErrTenantIDRequired = errors.New("tenant_id is required")
	ErrTenantIDInvalid  = errors.New("tenant_id must be a UUID")
	ErrTenantRequired   = errors.New("tenant is required")
	// ErrNoChange refuses an update that sets nothing.
	ErrNoChange = errors.New("name, domain, admin_domain, or image_domain is required")
	// ErrNotSuspended refuses deleting a tenant that is still served.
	ErrNotSuspended = errors.New("only a suspended tenant can be deleted")
	// ErrDeleting refuses resuming a tenant an operator asked to delete.
	ErrDeleting = errors.New("the tenant is being deleted")
	// ErrNameMismatch refuses a deletion confirmed with another name than the
	// tenant's.
	ErrNameMismatch = errors.New("name does not match the tenant's name")
)

// ParsePublicID trims the public ID a tenant is named by, refusing a blank
// one, without reading anything.
func ParsePublicID(raw string) (string, error) {
	publicID := strings.TrimSpace(raw)
	if publicID == "" {
		return "", &fielderr.Invalid{Field: FieldPublicID, Err: ErrPublicIDRequired}
	}
	return publicID, nil
}

// GetByID reads the tenant id names.
func GetByID(ctx context.Context, q dbmodels.Querier, id uuid.UUID) (dbmodels.Tenant, error) {
	return found(q.GetTenantByID(ctx, id))
}

// ParseID parses the tenant_id a request names a tenant by, without reading
// anything.
func ParseID(raw string) (uuid.UUID, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return uuid.Nil, &fielderr.Invalid{Field: FieldTenantID, Err: ErrTenantIDRequired}
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, &fielderr.Invalid{Field: FieldTenantID, Err: ErrTenantIDInvalid}
	}
	return id, nil
}

// Get reads the tenant named by its public ID.
func Get(ctx context.Context, q dbmodels.Querier, rawPublicID string) (dbmodels.Tenant, error) {
	publicID, err := ParsePublicID(rawPublicID)
	if err != nil {
		return dbmodels.Tenant{}, err
	}
	return found(q.GetTenantByPublicID(ctx, publicID))
}

// Find reads the tenant ref names by its public ID or by its domain.
func Find(ctx context.Context, q dbmodels.Querier, ref string) (dbmodels.Tenant, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return dbmodels.Tenant{}, &fielderr.Invalid{Field: FieldTenant, Err: ErrTenantRequired}
	}
	if publicid.Valid(ref) {
		tenant, err := found(q.GetTenantByPublicID(ctx, ref))
		if !errors.Is(err, ErrNotFound) {
			return tenant, err
		}
	}
	// A domain written in another form than the one it is stored in names it
	// too. The form given is tried first: a row stored before hosts were
	// normalized can hold it while another tenant holds the normalized one.
	domains := []string{ref}
	if host, err := normalizeHost(ref); err == nil && host != ref {
		domains = append(domains, host)
	}
	return found(q.GetTenantByDomains(ctx, domains))
}

// ListFilter narrows [List] to the tenants whose name and domain each contain
// what it gives, whatever the letter case. A blank field narrows nothing.
type ListFilter struct {
	Name   string
	Domain string
}

// List reads every tenant filter matches, the newest first.
func List(ctx context.Context, q dbmodels.Querier, filter ListFilter) ([]dbmodels.Tenant, error) {
	name, domain := strings.TrimSpace(filter.Name), strings.TrimSpace(filter.Domain)
	// As in [Find], a domain matches in the form given and in the one it is
	// stored in: a row stored before hosts were normalized can hold the first
	// while another tenant holds the second.
	domains := []string{}
	if domain != "" {
		domains = append(domains, domain)
	}
	if host, err := normalizeHost(domain); err == nil && host != domain {
		domains = append(domains, host)
	}
	tenants, err := q.ListTenantsMatching(ctx, dbmodels.ListTenantsMatchingParams{
		FilterName:    sql.NullString{String: name, Valid: name != ""},
		FilterDomains: domains,
	})
	if err != nil {
		return nil, fmt.Errorf("list tenants: %w", err)
	}
	return tenants, nil
}

func found(tenant dbmodels.Tenant, err error) (dbmodels.Tenant, error) {
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.Tenant{}, ErrNotFound
	}
	if err != nil {
		return dbmodels.Tenant{}, fmt.Errorf("get tenant: %w", err)
	}
	return tenant, nil
}

// UpdateParams replaces the name and domains of the tenant ID names.
// A nil field keeps what the tenant has; an AdminDomain or an ImageDomain of
// "" clears it.
type UpdateParams struct {
	ID          uuid.UUID
	Name        *string
	Domain      *string
	AdminDomain *string
	ImageDomain *string
}

// Change is an UpdateParams that passed [UpdateParams.Validate].
type Change struct {
	id          uuid.UUID
	name        *string
	domain      *string
	adminDomain *sql.NullString
	imageDomain *sql.NullString
}

// Validate normalizes p, or refuses it with a [*fielderr.Invalid], without
// reading anything.
func (p UpdateParams) Validate() (Change, error) {
	if p.ID == uuid.Nil {
		return Change{}, &fielderr.Invalid{Field: FieldTenantID, Err: ErrTenantIDRequired}
	}
	c := Change{id: p.ID}
	if p.Name != nil {
		name := strings.TrimSpace(*p.Name)
		if name == "" {
			return Change{}, &fielderr.Invalid{Field: FieldName, Err: ErrNameRequired}
		}
		c.name = &name
	}
	if p.Domain != nil {
		domain, err := requiredHost(*p.Domain)
		if err != nil {
			return Change{}, err
		}
		c.domain = &domain
	}
	if p.AdminDomain != nil {
		adminDomain, err := optionalHost(FieldAdminDomain, *p.AdminDomain)
		if err != nil {
			return Change{}, err
		}
		c.adminDomain = &adminDomain
	}
	if p.ImageDomain != nil {
		imageDomain, err := optionalHost(FieldImageDomain, *p.ImageDomain)
		if err != nil {
			return Change{}, err
		}
		c.imageDomain = &imageDomain
	}
	if c.name == nil && c.domain == nil && c.adminDomain == nil && c.imageDomain == nil {
		return Change{}, ErrNoChange
	}
	return c, nil
}

// Update writes c inside tx and files the entry under actor. A domain, admin
// domain, or image domain another tenant serves, as its domain, its console
// host, or its image host, is refused with a [*fielderr.Conflict], and so is a
// change that moves the console host it implies onto one: clearing the admin
// domain, or a domain whose admin.{domain} is taken.
//
// A change that moves any of the tenant's hosts also records in tx, through
// [revalidate.RecordDeferred], the drop of the storefront entries built from
// them, for the worker to send: publiractl makes this write as well as the
// Platform API, and holds no requester to send it with.
func Update(ctx context.Context, tx *sql.Tx, logger *slog.Logger, actor auditlog.PlatformActor, c Change) (dbmodels.Tenant, error) {
	q := dbmodels.New(tx)
	params := dbmodels.UpdateTenantInfoParams{ID: c.id}
	// Every change takes the lock before reading what it keeps, a rename alone
	// included: the write puts back the hosts it read, so a change to them that
	// committed in between would be undone, and a name another tenant claimed
	// once it was freed would be written back beside that claim unchecked.
	if err := lockHosts(ctx, q); err != nil {
		return dbmodels.Tenant{}, err
	}
	current, err := found(q.GetTenantByID(ctx, c.id))
	if err != nil {
		return dbmodels.Tenant{}, err
	}
	params.Name, params.Domain, params.AdminDomain, params.ImageDomain = current.Name, current.Domain, current.AdminDomain, current.ImageDomain
	if c.name != nil {
		params.Name = *c.name
	}
	// A rename alone moves no host name, so it is not judged by them. Any other
	// change is judged by all of them, so the ones it keeps are written in the
	// form they were judged in: a host left in another form because two tenants
	// claimed it is brought into it once one of them has given it up.
	if c.domain != nil || c.adminDomain != nil || c.imageDomain != nil {
		params.Domain = undotted(params.Domain)
		params.AdminDomain.String = undotted(params.AdminDomain.String)
		params.ImageDomain.String = undotted(params.ImageDomain.String)
		if c.domain != nil {
			params.Domain = *c.domain
		}
		if c.adminDomain != nil {
			params.AdminDomain = *c.adminDomain
		}
		if c.imageDomain != nil {
			params.ImageDomain = *c.imageDomain
		}
		if err := checkHosts(ctx, q, c.id, params.Domain, params.AdminDomain, params.ImageDomain); err != nil {
			return dbmodels.Tenant{}, err
		}
	}

	tenant, err := q.UpdateTenantInfo(ctx, params)
	if err != nil {
		if field := uniqueViolationField(err); field != "" {
			return dbmodels.Tenant{}, &fielderr.Conflict{Field: field}
		}
		return found(tenant, err)
	}
	if hostsMoved(current, tenant) {
		if err := revalidate.RecordDeferred(ctx, q, tenant.ID, hostCacheTags(tenant.ID), time.Now()); err != nil {
			return dbmodels.Tenant{}, err
		}
	}
	if err := writeTenantEntry(ctx, q, logger, actor, "tenant_info_updated", tenant); err != nil {
		return dbmodels.Tenant{}, err
	}
	return tenant, nil
}

// Suspend stops serving the tenant inside tx and files the entry under actor.
// Like a change to the tenant's hosts in [Update], it records the drop of the
// storefront entries built from them, so the storefront looks the host up
// again and answers it as suspended instead of serving what it holds.
func Suspend(ctx context.Context, tx *sql.Tx, logger *slog.Logger, actor auditlog.PlatformActor, id uuid.UUID) (dbmodels.Tenant, error) {
	return setStatus(ctx, tx, logger, actor, id, tenantstatus.Suspended, "tenant_suspended")
}

// Resume serves a suspended tenant again inside tx and files the entry under
// actor, recording the same drop as [Suspend] so the storefront stops
// answering the host as suspended. A tenant marked for deletion is refused
// with [ErrDeleting].
func Resume(ctx context.Context, tx *sql.Tx, logger *slog.Logger, actor auditlog.PlatformActor, id uuid.UUID) (dbmodels.Tenant, error) {
	if id == uuid.Nil {
		return dbmodels.Tenant{}, &fielderr.Invalid{Field: FieldTenantID, Err: ErrTenantIDRequired}
	}
	tenant, err := found(dbmodels.New(tx).GetTenantByIDForUpdate(ctx, id))
	if err != nil {
		return dbmodels.Tenant{}, err
	}
	if tenantstatus.IsDeleting(tenant) {
		return dbmodels.Tenant{}, ErrDeleting
	}
	return setStatus(ctx, tx, logger, actor, id, tenantstatus.Active, "tenant_resumed")
}

// Delete marks the suspended tenant id names for the worker to erase, inside
// tx, and files the entry under actor. name must be the tenant's name exactly,
// as the operator's confirmation of which tenant they are deleting: anything
// else is refused with [ErrNameMismatch] on [FieldName]. A tenant that is
// active is refused with [ErrNotSuspended]. A tenant already marked is left as
// it is, and answered as such with no second entry.
func Delete(ctx context.Context, tx *sql.Tx, logger *slog.Logger, actor auditlog.PlatformActor, id uuid.UUID, name string) (dbmodels.Tenant, error) {
	if id == uuid.Nil {
		return dbmodels.Tenant{}, &fielderr.Invalid{Field: FieldTenantID, Err: ErrTenantIDRequired}
	}
	q := dbmodels.New(tx)
	tenant, err := found(q.GetTenantByIDForUpdate(ctx, id))
	if err != nil {
		return dbmodels.Tenant{}, err
	}
	if name != tenant.Name {
		return dbmodels.Tenant{}, &fielderr.Invalid{Field: FieldName, Err: ErrNameMismatch}
	}
	if tenantstatus.IsDeleting(tenant) {
		return tenant, nil
	}
	if tenant.Status != tenantstatus.Suspended {
		return dbmodels.Tenant{}, ErrNotSuspended
	}
	marked, err := found(q.MarkTenantForDeletion(ctx, id))
	if err != nil {
		return dbmodels.Tenant{}, err
	}
	if err := auditlog.WritePlatform(ctx, q, logger, actor.Entry(auditlog.PlatformEntry{
		TenantID:   marked.ID,
		Action:     "tenant_deletion_requested",
		TargetType: "tenant",
		TargetID:   marked.ID.String(),
		Outcome:    auditlog.OutcomeSuccess,
		Tenant:     Snapshot(marked),
	})); err != nil {
		return dbmodels.Tenant{}, fmt.Errorf("audit tenant_deletion_requested: %w", err)
	}
	return marked, nil
}

// Snapshot is what an audit entry that outlives tenant keeps of it: its
// public ID, name, domain, and the host its console is served on.
func Snapshot(tenant dbmodels.Tenant) auditlog.TenantSnapshot {
	return auditlog.TenantSnapshot{
		PublicID:    tenant.PublicID,
		Name:        tenant.Name,
		Domain:      tenant.Domain,
		AdminDomain: consoleHost(tenant.Domain, tenant.AdminDomain),
	}
}

func setStatus(ctx context.Context, tx *sql.Tx, logger *slog.Logger, actor auditlog.PlatformActor, id uuid.UUID, status, action string) (dbmodels.Tenant, error) {
	if id == uuid.Nil {
		return dbmodels.Tenant{}, &fielderr.Invalid{Field: FieldTenantID, Err: ErrTenantIDRequired}
	}
	q := dbmodels.New(tx)
	tenant, err := found(q.UpdateTenantStatus(ctx, dbmodels.UpdateTenantStatusParams{ID: id, Status: status}))
	if err != nil {
		return dbmodels.Tenant{}, err
	}
	if err := revalidate.RecordDeferred(ctx, q, tenant.ID, hostCacheTags(tenant.ID), time.Now()); err != nil {
		return dbmodels.Tenant{}, err
	}
	if err := writeTenantEntry(ctx, q, logger, actor, action, tenant); err != nil {
		return dbmodels.Tenant{}, err
	}
	return tenant, nil
}

// EnableConsolePasswordSignIn turns the password sign-in to the tenant's console
// back on inside tx, keeping the clients it signs in with, and reports whether
// it was off.
func EnableConsolePasswordSignIn(ctx context.Context, tx *sql.Tx, logger *slog.Logger, actor auditlog.PlatformActor, tenant dbmodels.Tenant) (bool, error) {
	q := dbmodels.New(tx)
	if err := consolesignin.Lock(ctx, q, tenant.ID); err != nil {
		return false, err
	}
	config, err := consolesignin.Get(ctx, q, tenant.ID)
	if err != nil || !config.PasswordSignInDisabled {
		return false, err
	}
	disabled := false
	// No secret manager: the save keeps both clients, and seals nothing.
	_, changes, err := consolesignin.Save(ctx, q, nil, consolesignin.SaveParams{
		TenantID:         tenant.ID,
		PasswordDisabled: &disabled,
		ExpectedRevision: config.Revision,
	})
	if err != nil {
		return false, err
	}
	for _, change := range changes {
		if err := writeTenantEntry(ctx, q, logger, actor, change.Action, tenant); err != nil {
			return false, err
		}
	}
	return true, nil
}

func writeTenantEntry(ctx context.Context, q *dbmodels.Queries, logger *slog.Logger, actor auditlog.PlatformActor, action string, tenant dbmodels.Tenant) error {
	if err := auditlog.WritePlatform(ctx, q, logger, actor.Entry(auditlog.PlatformEntry{
		TenantID:   tenant.ID,
		Action:     action,
		TargetType: "tenant",
		TargetID:   tenant.ID.String(),
		Outcome:    auditlog.OutcomeSuccess,
	})); err != nil {
		return fmt.Errorf("audit %s: %w", action, err)
	}
	return nil
}

// Sole reads the install's only tenant, reporting false when there is none or
// more than one.
func Sole(ctx context.Context, q dbmodels.Querier) (dbmodels.Tenant, bool, error) {
	tenants, err := q.ListTenantsAsc(ctx, dbmodels.ListTenantsAscParams{Limit: 2})
	if err != nil {
		return dbmodels.Tenant{}, false, fmt.Errorf("list tenants: %w", err)
	}
	if len(tenants) != 1 {
		return dbmodels.Tenant{}, false, nil
	}
	return tenants[0], true, nil
}
