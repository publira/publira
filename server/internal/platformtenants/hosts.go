package platformtenants

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"golang.org/x/net/idna"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
)

// ErrInvalidHost refuses a domain, admin domain, or image domain that is not
// a host name, with an optional port.
var ErrInvalidHost = errors.New("must be a host name with an optional port, without a scheme, a path, or credentials")

// maxHostLength is the width of the tenants columns a host is stored in.
const maxHostLength = 255

// normalizeHost answers a tenant's host in the one form a request names it in,
// or refuses it with [ErrInvalidHost]. The web apps lower-case the host of a
// request before looking a tenant up, and browsers send it in its ASCII form
// and without the trailing dot of a fully qualified name, so a host stored in
// any other form is one no request reaches. A port is kept, without leading
// zeros: a host is matched with the port the request was sent to, which is how
// a local install serves on localhost:3080.
func normalizeHost(raw string) (string, error) {
	name, port := strings.TrimSpace(raw), ""
	if i := strings.LastIndexByte(name, ':'); i >= 0 {
		name, port = name[:i], name[i+1:]
		if port == "" || len(port) > 5 || strings.Trim(port, "0123456789") != "" {
			return "", ErrInvalidHost
		}
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 {
			return "", ErrInvalidHost
		}
		port = ":" + strconv.Itoa(n)
	}
	ascii, err := idna.Lookup.ToASCII(strings.TrimSuffix(name, "."))
	if err != nil {
		return "", ErrInvalidHost
	}
	ascii = strings.ToLower(ascii)
	for label := range strings.SplitSeq(ascii, ".") {
		if len(label) == 0 || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return "", ErrInvalidHost
		}
		for _, r := range label {
			if (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' {
				return "", ErrInvalidHost
			}
		}
	}
	host := ascii + port
	if len(ascii) > 253 || len(host) > maxHostLength {
		return "", ErrInvalidHost
	}
	return host, nil
}

// requiredHost normalizes the domain a tenant is served on, refusing a blank
// one.
func requiredHost(raw string) (string, error) {
	if strings.TrimSpace(raw) == "" {
		return "", &fielderr.Invalid{Field: FieldDomain, Err: ErrDomainRequired}
	}
	host, err := normalizeHost(raw)
	if err != nil {
		return "", &fielderr.Invalid{Field: FieldDomain, Err: err}
	}
	return host, nil
}

// optionalHost normalizes the admin domain or the image domain field names,
// answering NULL for a blank one.
func optionalHost(field, raw string) (sql.NullString, error) {
	if strings.TrimSpace(raw) == "" {
		return sql.NullString{}, nil
	}
	host, err := normalizeHost(raw)
	if err != nil {
		return sql.NullString{}, &fielderr.Invalid{Field: field, Err: err}
	}
	return sql.NullString{String: host, Valid: true}, nil
}

// consoleHost is the host a tenant's console is served on: its admin domain,
// or admin.{domain} when it stores none.
func consoleHost(domain string, adminDomain sql.NullString) string {
	if adminDomain.Valid {
		return adminDomain.String
	}
	return "admin." + domain
}

// lockHosts takes, until tx ends, the lock that serializes every write
// deciding which tenant a host name belongs to, so the answer [checkHosts]
// gives still holds when the write that follows it commits. Take it before
// reading anything the check is computed from.
func lockHosts(ctx context.Context, q *dbmodels.Queries) error {
	if err := q.LockTenantHosts(ctx); err != nil {
		return fmt.Errorf("lock tenant hosts: %w", err)
	}
	return nil
}

// checkHosts refuses the domain, admin domain, and image domain the tenant id
// is about to be written with when another tenant already serves any one of
// them, as its domain, as its console host, or as its image host. The proxy
// sends a host name to one app, and image delivery answers it as one tenant,
// so a name two tenants claim reaches one of them and never the other. The
// hosts are in the form [normalizeHost] answers, and the caller holds
// [lockHosts].
//
// A console host or an image host equal to another of the tenant's own hosts
// is refused too, for the same reason. Every collision is a
// [*fielderr.Conflict] on the field whose value is taken; a console host that
// is only implied is reported on [FieldAdminDomain] all the same, because
// giving the tenant an admin domain of its own is what resolves it.
func checkHosts(ctx context.Context, q *dbmodels.Queries, id uuid.UUID, domain string, adminDomain, imageDomain sql.NullString) error {
	console := consoleHost(domain, adminDomain)
	if console == domain {
		return &fielderr.Conflict{Field: FieldAdminDomain}
	}
	if imageDomain.Valid && (imageDomain.String == domain || imageDomain.String == console) {
		return &fielderr.Conflict{Field: FieldImageDomain}
	}
	taken, err := q.GetTenantHostsTaken(ctx, dbmodels.GetTenantHostsTakenParams{
		ID:          id,
		Domain:      domain,
		ConsoleHost: console,
		ImageHost:   imageDomain,
	})
	if err != nil {
		return fmt.Errorf("read tenant hosts: %w", err)
	}
	switch {
	case taken.DomainTaken:
		return &fielderr.Conflict{Field: FieldDomain}
	case taken.ConsoleHostTaken:
		return &fielderr.Conflict{Field: FieldAdminDomain}
	case taken.ImageHostTaken:
		return &fielderr.Conflict{Field: FieldImageDomain}
	default:
		return nil
	}
}

// undotted is a stored host in the form [normalizeHost] answers: in lower case
// and without a trailing dot, before its port when it has one. A host stored
// before hosts were normalized stays in another form for as long as another
// host is the same as it but for that.
func undotted(host string) string {
	name, port := strings.ToLower(host), ""
	if i := strings.LastIndexByte(name, ':'); i >= 0 {
		name, port = name[:i], name[i:]
	}
	return strings.TrimRight(name, ".") + port
}

// hostsMoved reports whether before and after differ in any of the tenant's
// hosts, which a rename alone never does.
func hostsMoved(before, after dbmodels.Tenant) bool {
	return before.Domain != after.Domain ||
		before.AdminDomain != after.AdminDomain ||
		before.ImageDomain != after.ImageDomain
}

// hostCacheTags names the storefront entries whose answers are built from the
// tenant's hosts. The catalog reads and the campaign banners carry image URLs,
// which are absolute on the image host when the tenant has one. The site read
// carries the tenant's own images and the domain every link that leaves the
// site is written against, and moving its tag is also what makes the
// storefront look up again a host it holds for the tenant, so the previous
// domain stops answering and a suspension or a resumption is seen on the next
// request. Every read that carries a single series' tag carries the list or
// the detail tag as well.
func hostCacheTags(tenantID uuid.UUID) []string {
	id := tenantID.String()
	return []string{
		fmt.Sprintf("tenant:%s:series:list", id),
		fmt.Sprintf("tenant:%s:series:detail", id),
		fmt.Sprintf("tenant:%s:creators", id),
		fmt.Sprintf("tenant:%s:labels", id),
		fmt.Sprintf("tenant:%s:campaign-banners", id),
		fmt.Sprintf("tenant:%s:site", id),
	}
}
