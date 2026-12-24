// Package tenantmembers holds what a tenant's console members and its
// administrator invitations are, for every surface that manages them: the
// Platform Console and publiractl on any tenant, and a tenant administrator on
// their own. Nothing here speaks Connect; each adapter maps the errors below to
// its own codes, and reports the field a [*fielderr.Invalid] names.
package tenantmembers

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/tenantlock"
	"github.com/publira/publira/server/internal/tenantwebauthn"
)

// The fields a refusal names, spelled as the Connect requests spell them.
const (
	FieldUserPublicID = "user_public_id"
	FieldEmail        = "email"
	FieldRole         = "role"
	FieldName         = "name"
	FieldPassword     = "password"
	FieldInvitationID = "invitation_id"
)

var (
	ErrUserPublicIDRequired = errors.New("user_public_id is required")
	ErrInvalidRole          = errors.New("invalid role")
	ErrMemberNotFound       = errors.New("member not found")
	// ErrLastAdmin refuses a change that would leave the tenant with no active
	// tenant_admin, and so with nobody who can sign in to manage it.
	ErrLastAdmin = errors.New("the tenant's last active tenant_admin cannot be removed or demoted")

	ErrUserOrEmailRequired = errors.New("user_public_id or email is required")
	ErrUserAndEmailBothSet = errors.New("user_public_id and email cannot both be set")
	ErrAlreadyMember       = errors.New("user already has tenant roles")
	ErrRoleAlreadyHeld     = errors.New("user already has this role")
	ErrNameRequired        = errors.New("name is required")
	ErrPasswordRequired    = errors.New("password is required")
)

// invalid refuses err under field, keeping err for errors.Is.
func invalid(field string, err error) error {
	return &fielderr.Invalid{Field: field, Err: err}
}

// normalizeRole is [NormalizeRole] refusing anything else under the role field.
func normalizeRole(raw string) (string, error) {
	role, ok := NormalizeRole(raw)
	if !ok {
		return "", invalid(FieldRole, ErrInvalidRole)
	}
	return role, nil
}

// normalizeEmail is [NormalizeEmail] refusing under the email field.
func normalizeEmail(raw string) (string, error) {
	email, err := NormalizeEmail(raw)
	if err != nil {
		return "", invalid(FieldEmail, err)
	}
	return email, nil
}

func userPublicID(raw string) (string, error) {
	publicID := strings.TrimSpace(raw)
	if publicID == "" {
		return "", invalid(FieldUserPublicID, ErrUserPublicIDRequired)
	}
	return publicID, nil
}

// NormalizeRole answers the console role raw names, or false for anything
// that is not one.
func NormalizeRole(raw string) (string, bool) {
	switch role := strings.TrimSpace(raw); role {
	case auth.RoleTenantAdmin, auth.RoleTenantEditor, auth.RoleTenantAuditor:
		return role, true
	default:
		return "", false
	}
}

// Member is a user holding a console role in a tenant, under the highest role
// they hold.
type Member struct {
	UserID    uuid.UUID
	PublicID  string
	Name      string
	Email     string
	Role      string
	Status    string
	CreatedAt time.Time
}

// ListParams is one page of a tenant's members or invitations, in
// (created_at, id) order. Cursor rules: proto/README.md.
type ListParams struct {
	TenantID  uuid.UUID
	Keys      pagination.TimeUUIDKeys
	Direction pagination.Direction
	Limit     int32
}

// ListMembers reads one page of the tenant's members. A backward page comes
// back in ascending order, for [pagination.Page] to flip.
func ListMembers(ctx context.Context, q dbmodels.Querier, p ListParams) ([]Member, error) {
	tenantID := uuid.NullUUID{UUID: p.TenantID, Valid: true}
	cursorID := uuid.NullUUID{UUID: p.Keys.ID, Valid: p.Keys.Valid}
	cursorCreatedAt := sql.NullTime{Time: p.Keys.Time, Valid: p.Keys.Valid}

	if p.Direction == pagination.Backward {
		rows, err := q.ListTenantMembersAsc(ctx, dbmodels.ListTenantMembersAscParams{
			TenantID:        tenantID,
			CursorID:        cursorID,
			CursorInclusive: p.Keys.Inclusive,
			CursorCreatedAt: cursorCreatedAt,
			Limit:           p.Limit,
		})
		if err != nil {
			return nil, err
		}
		members := make([]Member, len(rows))
		for i, row := range rows {
			members[i] = Member{UserID: row.UserID, PublicID: row.PublicID, Name: row.Name, Email: row.Email, Role: row.Role, Status: row.Status, CreatedAt: row.CreatedAt}
		}
		return members, nil
	}

	rows, err := q.ListTenantMembersDesc(ctx, dbmodels.ListTenantMembersDescParams{
		TenantID:        tenantID,
		CursorID:        cursorID,
		CursorInclusive: p.Keys.Inclusive,
		CursorCreatedAt: cursorCreatedAt,
		Limit:           p.Limit,
	})
	if err != nil {
		return nil, err
	}
	members := make([]Member, len(rows))
	for i, row := range rows {
		members[i] = Member{UserID: row.UserID, PublicID: row.PublicID, Name: row.Name, Email: row.Email, Role: row.Role, Status: row.Status, CreatedAt: row.CreatedAt}
	}
	return members, nil
}

// UpdateRoleParams replaces a member's console role with Role. The member is
// named by UserID, or by UserPublicID when UserID is unset.
type UpdateRoleParams struct {
	TenantID     uuid.UUID
	UserID       uuid.UUID
	UserPublicID string
	Role         string
	// KeepAnAdmin refuses the change with [ErrLastAdmin] when it would demote
	// the tenant's last active tenant_admin. The tenant's administrator lock is
	// taken either way, so a change without it still waits for one with it.
	KeepAnAdmin bool
}

// Validate refuses p over a field without reading anything, so an adapter can
// refuse it before it looks the tenant up.
func (p UpdateRoleParams) Validate() error {
	if err := validateUser(p.UserID, p.UserPublicID); err != nil {
		return err
	}
	_, err := normalizeRole(p.Role)
	return err
}

// UpdateRole replaces the member's roles with the one p names, inside tx.
func UpdateRole(ctx context.Context, tx *sql.Tx, p UpdateRoleParams) (Member, error) {
	if err := p.Validate(); err != nil {
		return Member{}, err
	}
	role, _ := NormalizeRole(p.Role)
	member, err := findMember(ctx, tx, p.TenantID, p.UserID, p.UserPublicID)
	if err != nil {
		return Member{}, err
	}
	if p.KeepAnAdmin && role != auth.RoleTenantAdmin {
		if err := refuseLastAdmin(ctx, tx, p.TenantID, member); err != nil {
			return Member{}, err
		}
	}

	if err := ReplaceRole(ctx, dbmodels.New(tx), p.TenantID, member.UserID, role); err != nil {
		return Member{}, err
	}
	member.Role = role
	return member, nil
}

// RemoveParams takes every console role away from a member, who stays a user
// of the tenant. The member is named by UserID, or by UserPublicID when UserID
// is unset.
type RemoveParams struct {
	TenantID     uuid.UUID
	UserID       uuid.UUID
	UserPublicID string
	// KeepAnAdmin refuses the removal with [ErrLastAdmin] when it would remove
	// the tenant's last active tenant_admin. The tenant's administrator lock is
	// taken either way, so a removal without it still waits for one with it.
	KeepAnAdmin bool
}

// Validate refuses p over a field without reading anything.
func (p RemoveParams) Validate() error {
	return validateUser(p.UserID, p.UserPublicID)
}

// Remove deletes the member's roles inside tx.
func Remove(ctx context.Context, tx *sql.Tx, p RemoveParams) (Member, error) {
	member, err := findMember(ctx, tx, p.TenantID, p.UserID, p.UserPublicID)
	if err != nil {
		return Member{}, err
	}
	if p.KeepAnAdmin {
		if err := refuseLastAdmin(ctx, tx, p.TenantID, member); err != nil {
			return Member{}, err
		}
	}

	if err := dbmodels.New(tx).DeleteTenantUserRolesByUserID(ctx, dbmodels.DeleteTenantUserRolesByUserIDParams{TenantID: p.TenantID, UserID: member.UserID}); err != nil {
		return Member{}, fmt.Errorf("delete tenant user roles: %w", err)
	}
	return member, nil
}

// findMember takes the tenant's administrator lock and then resolves the user
// and the role they hold now, so two administrators demoting each other at once
// cannot both see the other one left, and a last-admin check cannot count an
// administrator a change without that check is taking away.
func findMember(ctx context.Context, tx *sql.Tx, tenantID, userID uuid.UUID, rawPublicID string) (Member, error) {
	if err := validateUser(userID, rawPublicID); err != nil {
		return Member{}, err
	}
	if err := lockAdmins(ctx, tx, tenantID); err != nil {
		return Member{}, err
	}

	q := dbmodels.New(tx)
	member, err := tenantUser(ctx, q, tenantID, userID, strings.TrimSpace(rawPublicID))
	if err != nil {
		return Member{}, lookupError(err)
	}
	roles, err := q.ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: tenantID, UserID: member.UserID})
	if err != nil {
		return Member{}, fmt.Errorf("list tenant user roles: %w", err)
	}
	if len(roles) == 0 {
		return Member{}, ErrMemberNotFound
	}

	member.Role = auth.ResolveTenantRole(roles)
	return member, nil
}

// KeepAnAdminBeside refuses with [ErrLastAdmin] when userID is the tenant's
// last active tenant_admin, for an action that takes the account itself away —
// suspending or deleting it — rather than its role. It takes the tenant's
// administrator lock first, as [UpdateRole] and [Remove] do, so two
// administrators suspending each other at once cannot both see the other one
// left. An account that holds no tenant_admin role is never refused.
func KeepAnAdminBeside(ctx context.Context, tx *sql.Tx, tenantID, userID uuid.UUID) error {
	if err := lockAdmins(ctx, tx, tenantID); err != nil {
		return err
	}
	roles, err := dbmodels.New(tx).ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: tenantID, UserID: userID})
	if err != nil {
		return fmt.Errorf("list tenant user roles: %w", err)
	}
	return refuseLastAdmin(ctx, tx, tenantID, Member{UserID: userID, Role: auth.ResolveTenantRole(roles)})
}

// lockAdmins takes the tenant's administrator lock for the rest of tx. Every
// change that reads a member's role and then replaces it takes it first, so a
// promotion committed in between cannot be overwritten by a role read before it.
func lockAdmins(ctx context.Context, tx *sql.Tx, tenantID uuid.UUID) error {
	return tenantlock.Take(ctx, tx, "tenant-admins:"+tenantID.String())
}

// GrantAtLeast leaves userID holding the stronger of role and the console role
// it holds now, inside tx and under the tenant's administrator lock, and
// answers the role it holds afterwards. It never lowers a role, so it can never
// take the tenant's last tenant_admin away.
func GrantAtLeast(ctx context.Context, tx *sql.Tx, tenantID, userID uuid.UUID, role string) (string, error) {
	if err := lockAdmins(ctx, tx, tenantID); err != nil {
		return "", err
	}
	q := dbmodels.New(tx)
	held, err := q.ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: tenantID, UserID: userID})
	if err != nil {
		return "", fmt.Errorf("list tenant user roles: %w", err)
	}
	granted := auth.ResolveTenantRole(append(held, role))
	if err := ReplaceRole(ctx, q, tenantID, userID, granted); err != nil {
		return "", err
	}
	return granted, nil
}

func refuseLastAdmin(ctx context.Context, tx *sql.Tx, tenantID uuid.UUID, member Member) error {
	if member.Role != auth.RoleTenantAdmin {
		return nil
	}
	others, err := dbmodels.New(tx).CountOtherActiveTenantAdmins(ctx, dbmodels.CountOtherActiveTenantAdminsParams{
		TenantID: tenantID,
		UserID:   member.UserID,
	})
	if err != nil {
		return fmt.Errorf("count other active tenant admins: %w", err)
	}
	if others == 0 {
		return ErrLastAdmin
	}
	return nil
}

// ReplaceRole leaves userID holding role and no other console role in the tenant.
func ReplaceRole(ctx context.Context, q *dbmodels.Queries, tenantID, userID uuid.UUID, role string) error {
	if err := q.DeleteTenantUserRolesByUserID(ctx, dbmodels.DeleteTenantUserRolesByUserIDParams{TenantID: tenantID, UserID: userID}); err != nil {
		return fmt.Errorf("delete tenant user roles: %w", err)
	}
	if _, err := q.CreateTenantUserRole(ctx, dbmodels.CreateTenantUserRoleParams{
		ID:       uuid.Must(uuid.NewV7()),
		TenantID: tenantID,
		UserID:   userID,
		Role:     role,
	}); err != nil {
		return fmt.Errorf("create tenant user role: %w", err)
	}
	return nil
}

// AddParams gives a user the tenant already has a console role. The user is
// named by UserID (or UserPublicID when UserID is unset) or by email, never
// both.
type AddParams struct {
	TenantID     uuid.UUID
	UserID       uuid.UUID
	UserPublicID string
	Email        string
	Role         string
}

// Validate refuses p without reading anything.
func (p AddParams) Validate() error {
	_, _, _, err := p.normalize()
	return err
}

func (p AddParams) normalize() (publicID, email, role string, err error) {
	if publicID, email, err = normalizeUserRef(p.UserID, p.UserPublicID, p.Email); err != nil {
		return "", "", "", err
	}
	if role, err = normalizeRole(p.Role); err != nil {
		return "", "", "", err
	}
	return publicID, email, role, nil
}

// normalizeUserRef refuses a user named by none of userID, a public ID, and an
// address, or by an address beside one of the others, and answers the public
// ID trimmed and the address normalized.
func normalizeUserRef(userID uuid.UUID, rawPublicID, rawEmail string) (publicID, email string, err error) {
	publicID = strings.TrimSpace(rawPublicID)
	email = strings.TrimSpace(rawEmail)
	namesUser := userID != uuid.Nil || publicID != ""
	switch {
	case !namesUser && email == "":
		return "", "", ErrUserOrEmailRequired
	case namesUser && email != "":
		return "", "", ErrUserAndEmailBothSet
	}
	if email != "" {
		if email, err = normalizeEmail(email); err != nil {
			return "", "", err
		}
	}
	return publicID, email, nil
}

// userByRef reads the tenant's user named by email, or by userID or publicID
// as [tenantUser] does when email is empty, as a [Member] without a role. A
// user the tenant does not have answers [ErrMemberNotFound].
func userByRef(ctx context.Context, q *dbmodels.Queries, tenantID, userID uuid.UUID, publicID, email string) (Member, error) {
	if email == "" {
		member, err := tenantUser(ctx, q, tenantID, userID, publicID)
		if err != nil {
			return Member{}, lookupError(err)
		}
		return member, nil
	}
	user, err := q.GetUserByEmailForTenant(ctx, dbmodels.GetUserByEmailForTenantParams{
		TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
		Email:    email,
	})
	if err != nil {
		return Member{}, lookupError(err)
	}
	return Member{UserID: user.ID, PublicID: user.PublicID, Name: user.Name, Email: user.Email, Status: user.Status, CreatedAt: user.CreatedAt}, nil
}

// Add gives the user p names the role inside tx. A user who already holds a
// console role is refused with [ErrAlreadyMember]: changing it is
// [UpdateRole]'s. An account [grantable] does not accept is refused with
// [ErrAccountSuspended] or [ErrAccountUnconfirmed]. The roles are read under
// the tenant's administrator lock, so two adds of one user at once cannot both
// find none and leave the user holding two roles.
func Add(ctx context.Context, tx *sql.Tx, p AddParams) (Member, error) {
	publicID, email, role, err := p.normalize()
	if err != nil {
		return Member{}, err
	}
	q := dbmodels.New(tx)
	member, err := userByRef(ctx, q, p.TenantID, p.UserID, publicID, email)
	if err != nil {
		return Member{}, err
	}
	user, err := lockAccount(ctx, tx, p.TenantID, member.UserID)
	if err != nil {
		return Member{}, err
	}
	if err := refuseUngrantable(user); err != nil {
		return Member{}, err
	}

	roles, err := q.ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: p.TenantID, UserID: member.UserID})
	if err != nil {
		return Member{}, fmt.Errorf("list tenant user roles: %w", err)
	}
	if len(roles) > 0 {
		return Member{}, ErrAlreadyMember
	}
	if _, err := q.CreateTenantUserRole(ctx, dbmodels.CreateTenantUserRoleParams{
		ID:       uuid.Must(uuid.NewV7()),
		TenantID: p.TenantID,
		UserID:   member.UserID,
		Role:     role,
	}); err != nil {
		if dberr.IsUniqueViolation(err) {
			return Member{}, ErrRoleAlreadyHeld
		}
		return Member{}, fmt.Errorf("create tenant user role: %w", err)
	}
	member.Role = role
	return member, nil
}

// validateUser refuses a member named by neither userID nor a public ID.
func validateUser(userID uuid.UUID, rawPublicID string) error {
	if userID != uuid.Nil {
		return nil
	}
	_, err := userPublicID(rawPublicID)
	return err
}

// tenantUser reads the tenant's user named by userID, or by publicID when
// userID is unset, as a [Member] without a role. A user of another tenant
// answers [sql.ErrNoRows].
func tenantUser(ctx context.Context, q *dbmodels.Queries, tenantID, userID uuid.UUID, publicID string) (Member, error) {
	if userID == uuid.Nil {
		user, err := q.GetUserByPublicIDForTenant(ctx, dbmodels.GetUserByPublicIDForTenantParams{
			TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
			PublicID: publicID,
		})
		if err != nil {
			return Member{}, err
		}
		return Member{UserID: user.ID, PublicID: user.PublicID, Name: user.Name, Email: user.Email, Status: user.Status, CreatedAt: user.CreatedAt}, nil
	}
	user, err := q.GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenantID, ID: userID})
	if err != nil {
		return Member{}, err
	}
	if !user.TenantID.Valid || user.TenantID.UUID != tenantID {
		return Member{}, sql.ErrNoRows
	}
	return Member{UserID: user.ID, PublicID: user.PublicID, Name: user.Name, Email: user.Email, Status: user.Status, CreatedAt: user.CreatedAt}, nil
}

func lookupError(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return ErrMemberNotFound
	}
	return fmt.Errorf("get tenant member: %w", err)
}

// AccountParams is a user the tenant does not have yet, holding a console
// role from the start.
type AccountParams struct {
	TenantID uuid.UUID
	Email    string
	Name     string
	// Password is hashed as given.
	Password string
	// WithoutPassword creates the account with none, for a caller that links it
	// to a provider account in the same transaction. Password is not read.
	WithoutPassword bool
	Role            string
}

// Validate refuses p without reading anything.
func (p AccountParams) Validate() error {
	if _, err := normalizeEmail(p.Email); err != nil {
		return err
	}
	if strings.TrimSpace(p.Name) == "" {
		return invalid(FieldName, ErrNameRequired)
	}
	if err := checkNewPassword(p.Password, p.WithoutPassword); err != nil {
		return err
	}
	_, err := normalizeRole(p.Role)
	return err
}

func checkNewPassword(password string, without bool) error {
	if without {
		return nil
	}
	if strings.TrimSpace(password) == "" {
		return invalid(FieldPassword, ErrPasswordRequired)
	}
	if err := auth.CheckNewPassword(password); err != nil {
		return invalid(FieldPassword, err)
	}
	return nil
}

// hashNewPassword is what password_hash holds for password, NULL without one.
func hashNewPassword(password string, without bool) (sql.NullString, error) {
	if without {
		return sql.NullString{}, nil
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return sql.NullString{}, fmt.Errorf("hash password: %w", err)
	}
	return sql.NullString{String: hash, Valid: true}, nil
}

// CreateAccount creates the user inside tx, active and with its email marked
// verified, and gives it the role. No mail is sent: whoever holds the password
// signs in with it. An address that already belongs to a user of the tenant is
// refused with a [*fielderr.Conflict] on the email field.
func CreateAccount(ctx context.Context, tx *sql.Tx, p AccountParams) (Member, error) {
	if err := p.Validate(); err != nil {
		return Member{}, err
	}
	email, _ := NormalizeEmail(p.Email)
	role, _ := NormalizeRole(p.Role)
	q := dbmodels.New(tx)

	passwordHash, err := hashNewPassword(p.Password, p.WithoutPassword)
	if err != nil {
		return Member{}, err
	}
	userID, err := uuid.NewV7()
	if err != nil {
		return Member{}, err
	}
	user, err := publicid.InsertTx(ctx, tx, func(publicID string) (dbmodels.User, error) {
		return q.CreateUser(ctx, dbmodels.CreateUserParams{
			ID:           userID,
			TenantID:     uuid.NullUUID{UUID: p.TenantID, Valid: true},
			PublicID:     publicID,
			Email:        email,
			PasswordHash: passwordHash,
			Name:         strings.TrimSpace(p.Name),
			// The administrator who chose the password is trusted with the
			// address, which is what marks it confirmed below.
			PasswordProvenAt: sql.NullTime{Time: time.Now(), Valid: passwordHash.Valid},
		})
	})
	if err != nil {
		if dberr.UniqueViolationConstraint(err) == "idx_users_tenant_id_email" {
			return Member{}, &fielderr.Conflict{Field: FieldEmail}
		}
		return Member{}, fmt.Errorf("create user: %w", err)
	}
	if user, err = q.UpdateUserEmailVerifiedAtByID(ctx, dbmodels.UpdateUserEmailVerifiedAtByIDParams{
		TenantID:        p.TenantID,
		ID:              user.ID,
		EmailVerifiedAt: sql.NullTime{Time: time.Now(), Valid: true},
	}); err != nil {
		return Member{}, fmt.Errorf("verify user email: %w", err)
	}
	if user.Status != "active" {
		if user, err = q.UpdateUserStatusByID(ctx, dbmodels.UpdateUserStatusByIDParams{TenantID: p.TenantID, ID: user.ID, Status: "active"}); err != nil {
			return Member{}, fmt.Errorf("activate user: %w", err)
		}
	}
	if err := ReplaceRole(ctx, q, p.TenantID, user.ID, role); err != nil {
		return Member{}, err
	}
	return Member{UserID: user.ID, PublicID: user.PublicID, Name: user.Name, Email: user.Email, Role: role, Status: user.Status, CreatedAt: user.CreatedAt}, nil
}

// ErrAccountSuspended refuses a console role to an account an administrator
// suspended: the role would come with the account active again, which only
// unsuspending it may do.
var ErrAccountSuspended = errors.New("account is suspended")

// AddressConfirmed reports whether the owner of user's address has proved it
// is theirs. Until then the account's name and password were set by whoever
// typed the address into a sign-up form, who need not be its owner, so neither
// is trusted with a console role.
func AddressConfirmed(user dbmodels.User) bool {
	return user.EmailVerifiedAt.Valid
}

// CredentialsProven reports whether only a proven holder of user's address can
// sign in to it with a password: the address is confirmed, and the account has
// no password or one set by someone who had proved the address, as
// password_proven_at records. Confirming the address does not prove the
// password on its own: a sign-up's confirmation link shows who reads the
// mailbox, while the password is still whatever the person who filled in the
// form chose, and that person need not be the same one.
//
// Granting a console role without an invitation, and handing an invited
// account over without asking for a new password, both read this.
func CredentialsProven(user dbmodels.User) bool {
	return AddressConfirmed(user) && (!user.PasswordHash.Valid || user.PasswordProvenAt.Valid)
}

// ErrAccountUnconfirmed refuses a console role given without an invitation to
// an account [grantable] does not accept for a reason other than a suspension:
// [CredentialsProven] does not hold, or it is not active yet. Inviting the
// address instead mails a link that hands the account to whoever follows it,
// as [ClaimInvited] does.
var ErrAccountUnconfirmed = errors.New("account credentials are not proven by the address owner")

// grantable reports whether user may be given a console role on an
// administrator's word alone, without its owner following a link mailed to
// its address: it is active, and [CredentialsProven] holds. Any other account
// is readied for the role by [ClaimInvited] when its invitation is accepted.
func grantable(user dbmodels.User) bool {
	return user.Status == "active" && CredentialsProven(user)
}

// refuseUngrantable answers why user may not be given a console role without
// an invitation, or nil when [grantable] accepts it.
func refuseUngrantable(user dbmodels.User) error {
	switch {
	case grantable(user):
		return nil
	case user.Status == "suspended":
		return ErrAccountSuspended
	default:
		return ErrAccountUnconfirmed
	}
}

// lockAccount takes the tenant's administrator lock and then userID's row for
// the rest of tx, in the order suspending a member takes them, so the two
// cannot wait on each other, and reads the account as it stands under them.
func lockAccount(ctx context.Context, tx *sql.Tx, tenantID, userID uuid.UUID) (dbmodels.User, error) {
	if err := lockAdmins(ctx, tx, tenantID); err != nil {
		return dbmodels.User{}, err
	}
	user, err := dbmodels.New(tx).GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenantID, ID: userID})
	if err != nil {
		return dbmodels.User{}, fmt.Errorf("lock user: %w", err)
	}
	return user, nil
}

// ClaimParams is an existing account of the tenant that accepting an
// invitation hands to the invitee.
type ClaimParams struct {
	TenantID uuid.UUID
	UserID   uuid.UUID
	// Name and Password replace the account's own when [CredentialsProven]
	// does not hold, and are required then. They are not read otherwise.
	Name     string
	Password string
	// WithoutPassword leaves such an account with no password, for a caller that
	// links it to a provider account in the same transaction. Password is not
	// read.
	WithoutPassword bool
}

// ClaimInvited readies an existing account for the console role an invitation
// gives, inside tx, on the strength of the invitee having followed the link
// mailed to its address. An account an administrator suspended is refused with
// [ErrAccountSuspended]. One [CredentialsProven] does not accept is handed
// over as it requires: Name and Password replace its own, the address and the
// password are marked proven, anything signed for it before stops working, and
// the provider accounts and site passkeys whoever held it could sign in with
// are taken off it.
// The role itself is the caller's to grant.
func ClaimInvited(ctx context.Context, tx *sql.Tx, p ClaimParams) (dbmodels.User, error) {
	user, err := lockAccount(ctx, tx, p.TenantID, p.UserID)
	if err != nil {
		return dbmodels.User{}, err
	}
	switch err := refuseUngrantable(user); {
	case err == nil:
		return user, nil
	case errors.Is(err, ErrAccountSuspended):
		return dbmodels.User{}, err
	}

	q := dbmodels.New(tx)
	if CredentialsProven(user) {
		if err := q.ActivateInactiveUserByID(ctx, dbmodels.ActivateInactiveUserByIDParams{TenantID: p.TenantID, ID: user.ID}); err != nil {
			return dbmodels.User{}, fmt.Errorf("activate user: %w", err)
		}
		user.Status = "active"
		return user, nil
	}

	name := strings.TrimSpace(p.Name)
	if name == "" {
		return dbmodels.User{}, invalid(FieldName, ErrNameRequired)
	}
	if err := checkNewPassword(p.Password, p.WithoutPassword); err != nil {
		return dbmodels.User{}, err
	}
	passwordHash, err := hashNewPassword(p.Password, p.WithoutPassword)
	if err != nil {
		return dbmodels.User{}, err
	}
	user, err = q.ClaimUnprovenUserByID(ctx, dbmodels.ClaimUnprovenUserByIDParams{
		TenantID:     p.TenantID,
		ID:           user.ID,
		Name:         name,
		PasswordHash: passwordHash,
	})
	if err != nil {
		return dbmodels.User{}, fmt.Errorf("claim unproven user: %w", err)
	}
	if err := dropWaysIn(ctx, q, p.TenantID, user.ID); err != nil {
		return dbmodels.User{}, err
	}
	return user, nil
}

// dropWaysIn takes every provider account and site passkey off userID. A
// provider account signs in to the console too, and a passkey to the site,
// where another provider account can be linked. A console passkey stays: it is
// no way in without the password.
func dropWaysIn(ctx context.Context, q *dbmodels.Queries, tenantID, userID uuid.UUID) error {
	if err := outbox.QueueAppleSignInTokenRevocationsForUser(ctx, q, tenantID, userID); err != nil {
		return err
	}
	if err := q.DeleteUserIdentitiesForUser(ctx, dbmodels.DeleteUserIdentitiesForUserParams{TenantID: tenantID, UserID: userID}); err != nil {
		return fmt.Errorf("delete linked identities: %w", err)
	}
	if _, err := q.DeleteUserWebauthnCredentialsByUserID(ctx, dbmodels.DeleteUserWebauthnCredentialsByUserIDParams{
		TenantID:     tenantID,
		UserID:       userID,
		RelyingParty: tenantwebauthn.KindSite,
	}); err != nil {
		return fmt.Errorf("delete site passkeys: %w", err)
	}
	return nil
}

// FindByEmail reads the user of the tenant rawEmail names, with the highest
// console role it holds or "" when it holds none, reporting whether there is
// one.
func FindByEmail(ctx context.Context, q dbmodels.Querier, tenantID uuid.UUID, rawEmail string) (Member, bool, error) {
	email, err := normalizeEmail(rawEmail)
	if err != nil {
		return Member{}, false, err
	}
	user, err := q.GetUserByEmailForTenant(ctx, dbmodels.GetUserByEmailForTenantParams{
		TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
		Email:    email,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return Member{}, false, nil
	}
	if err != nil {
		return Member{}, false, fmt.Errorf("get user by email: %w", err)
	}
	roles, err := q.ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: tenantID, UserID: user.ID})
	if err != nil {
		return Member{}, false, fmt.Errorf("list tenant user roles: %w", err)
	}
	return Member{UserID: user.ID, PublicID: user.PublicID, Name: user.Name, Email: user.Email, Role: auth.ResolveTenantRole(roles), Status: user.Status, CreatedAt: user.CreatedAt}, true, nil
}

// FirstActiveAdmin reads the tenant's oldest active member holding the admin
// role, reporting whether it has one. A suspended administrator is passed
// over, since it cannot sign in to manage the tenant.
func FirstActiveAdmin(ctx context.Context, q dbmodels.Querier, tenantID uuid.UUID) (Member, bool, error) {
	var keys pagination.TimeUUIDKeys
	const pageSize = 100
	for {
		page, err := ListMembers(ctx, q, ListParams{TenantID: tenantID, Keys: keys, Direction: pagination.Backward, Limit: pageSize})
		if err != nil {
			return Member{}, false, err
		}
		for _, member := range page {
			if member.Role == auth.RoleTenantAdmin && member.Status == "active" {
				return member, true, nil
			}
		}
		if len(page) < pageSize {
			return Member{}, false, nil
		}
		last := page[len(page)-1]
		keys = pagination.TimeUUIDKeys{Time: last.CreatedAt, ID: last.UserID, Valid: true}
	}
}
