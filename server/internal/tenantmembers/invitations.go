package tenantmembers

import (
	"context"
	crand "crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/consolesignin"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
)

// InvitationTTL is how long an invitation's link can be accepted, counted from
// its creation or its latest resend.
const InvitationTTL = 24 * time.Hour

var (
	ErrEmailRequired         = errors.New("email is required")
	ErrInvalidEmail          = errors.New("invalid email")
	ErrInvitationNotFound    = errors.New("invitation not found")
	ErrInvitationAccepted    = errors.New("invitation already accepted")
	ErrInvitationWasCanceled = errors.New("invitation already canceled")
	ErrInvalidInvitationID   = errors.New("invalid invitation_id")
)

// ParseInvitationID reads the ID an invitation is named by.
func ParseInvitationID(raw string) (uuid.UUID, error) {
	id, err := uuid.Parse(strings.TrimSpace(raw))
	if err != nil {
		return uuid.Nil, invalid(FieldInvitationID, ErrInvalidInvitationID)
	}
	return id, nil
}

// Invitation statuses, as [InvitationStatus] reports them.
const (
	StatusPending  = "pending"
	StatusAccepted = "accepted"
	StatusCanceled = "canceled"
	StatusExpired  = "expired"
)

// InvitationStatus is where invitation stands at now.
func InvitationStatus(invitation dbmodels.TenantAdminInvitation, now time.Time) string {
	switch {
	case invitation.AcceptedAt.Valid:
		return StatusAccepted
	case invitation.CanceledAt.Valid:
		return StatusCanceled
	case !invitation.ExpiresAt.After(now):
		return StatusExpired
	default:
		return StatusPending
	}
}

// NormalizeEmail answers the address an invitation is keyed on, and the one a
// member's account is created with or looked up by: the address
// [emailaddress.Parse] reads from raw, in the form [emailaddress.Normalize]
// answers, refused when raw is not an address.
func NormalizeEmail(raw string) (string, error) {
	if strings.TrimSpace(raw) == "" {
		return "", ErrEmailRequired
	}
	address, err := emailaddress.Parse(raw)
	if err != nil {
		return "", ErrInvalidEmail
	}
	return emailaddress.Normalize(address), nil
}

// ListInvitations reads one page of the tenant's invitations. A backward page
// comes back in ascending order, for [pagination.Page] to flip.
func ListInvitations(ctx context.Context, q dbmodels.Querier, p ListParams) ([]dbmodels.TenantAdminInvitation, error) {
	cursorID := uuid.NullUUID{UUID: p.Keys.ID, Valid: p.Keys.Valid}
	cursorCreatedAt := sql.NullTime{Time: p.Keys.Time, Valid: p.Keys.Valid}
	if p.Direction == pagination.Backward {
		return q.ListTenantAdminInvitationsAsc(ctx, dbmodels.ListTenantAdminInvitationsAscParams{
			TenantID:        p.TenantID,
			CursorID:        cursorID,
			CursorCreatedAt: cursorCreatedAt,
			CursorInclusive: p.Keys.Inclusive,
			Limit:           p.Limit,
		})
	}
	return q.ListTenantAdminInvitationsDesc(ctx, dbmodels.ListTenantAdminInvitationsDescParams{
		TenantID:        p.TenantID,
		CursorID:        cursorID,
		CursorCreatedAt: cursorCreatedAt,
		CursorInclusive: p.Keys.Inclusive,
		Limit:           p.Limit,
	})
}

// InviteParams gives Email a console role in the tenant.
type InviteParams struct {
	TenantID uuid.UUID
	Email    string
	// Role is the console role to give; empty is tenant_admin.
	Role string
	// AllowMail, when set, is asked before anything is written for an address
	// that will be mailed, and its error is returned as is.
	AllowMail func(email string) error
}

// Invited is what [Invite] did: either it granted Role to UserID, a user the
// tenant already had, or it left Invitation pending with its mail queued.
type Invited struct {
	// Email is the normalized address.
	Email                  string
	Role                   string
	Invitation             dbmodels.TenantAdminInvitation
	RoleGrantedImmediately bool
	UserID                 uuid.UUID
}

// Validate refuses p without reading anything.
func (p InviteParams) Validate() error {
	_, _, err := p.normalize()
	return err
}

func (p InviteParams) normalize() (email, role string, err error) {
	if email, err = normalizeEmail(p.Email); err != nil {
		return "", "", err
	}
	if strings.TrimSpace(p.Role) == "" {
		return email, auth.RoleTenantAdmin, nil
	}
	if role, err = normalizeRole(p.Role); err != nil {
		return "", "", err
	}
	return email, role, nil
}

// Invite gives the address the role inside tx. An address that belongs to an
// account of the tenant [grantable] accepts is granted the role on the spot;
// any other is sent an invitation, rearming the one it already has with this
// role. That includes an account whose password was chosen by whoever typed
// the address into a sign-up form, whether or not the sign-up's confirmation
// link was followed since: the role waits for the link mailed to the address,
// which [ClaimInvited] hands the account over on. So does an account the
// tenant's console [consolesignin.ShutsOut], a member's included, since
// accepting with a provider account is what gives it a way in; accepting never
// lowers a role it holds. A rearmed invitation is
// pending whatever became of it before, so an address whose account accepted
// one and was deleted since is invited anew.
//
// A user granted tenant_admin on the spot loses any role they held, which can
// only be a weaker one. Any other role is refused with [ErrAlreadyMember] when
// the user already holds one: replacing it could demote an administrator,
// which is [UpdateRole]'s to do, behind its check for the last one. Both read
// the role under the tenant's administrator lock, as [UpdateRole] does.
func Invite(ctx context.Context, tx *sql.Tx, p InviteParams) (Invited, error) {
	email, role, err := p.normalize()
	if err != nil {
		return Invited{}, err
	}
	q := dbmodels.New(tx)

	user, err := q.GetUserByEmailForTenant(ctx, dbmodels.GetUserByEmailForTenantParams{
		TenantID: uuid.NullUUID{UUID: p.TenantID, Valid: true},
		Email:    email,
	})
	switch {
	case err == nil:
		if user, err = lockAccount(ctx, tx, p.TenantID, user.ID); err != nil {
			return Invited{}, err
		}
		if !grantable(user) {
			break
		}
		shutOut, err := consolesignin.ShutsOut(ctx, q, p.TenantID, user.ID)
		if err != nil {
			return Invited{}, err
		}
		if shutOut {
			break
		}
		if role != auth.RoleTenantAdmin {
			roles, err := q.ListTenantUserRoles(ctx, dbmodels.ListTenantUserRolesParams{TenantID: p.TenantID, UserID: user.ID})
			if err != nil {
				return Invited{}, fmt.Errorf("list tenant user roles: %w", err)
			}
			if len(roles) > 0 {
				return Invited{}, ErrAlreadyMember
			}
		}
		if err := ReplaceRole(ctx, q, p.TenantID, user.ID, role); err != nil {
			return Invited{}, err
		}
		return Invited{Email: email, Role: role, RoleGrantedImmediately: true, UserID: user.ID}, nil
	case !errors.Is(err, sql.ErrNoRows):
		return Invited{}, fmt.Errorf("get user by email for tenant: %w", err)
	}

	existing, err := q.GetTenantAdminInvitationByTenantAndEmail(ctx, dbmodels.GetTenantAdminInvitationByTenantAndEmailParams{TenantID: p.TenantID, Email: email})
	found := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Invited{}, fmt.Errorf("get tenant admin invitation: %w", err)
	}
	if err := allowMail(p.AllowMail, email); err != nil {
		return Invited{}, err
	}

	var invitation dbmodels.TenantAdminInvitation
	if found {
		invitation, err = rearm(ctx, q, p.TenantID, existing.Email, role)
	} else {
		invitation, err = IssueInvitation(ctx, q, p.TenantID, email, role)
	}
	if err != nil {
		return Invited{}, err
	}
	return Invited{Email: email, Role: role, Invitation: invitation}, nil
}

// IssueInvitation creates a new invitation granting role for an address that
// has no invitation in the tenant, and queues its mail on q.
func IssueInvitation(ctx context.Context, q *dbmodels.Queries, tenantID uuid.UUID, email, role string) (dbmodels.TenantAdminInvitation, error) {
	token, err := newToken()
	if err != nil {
		return dbmodels.TenantAdminInvitation{}, err
	}
	invitation, err := q.CreateTenantAdminInvitation(ctx, dbmodels.CreateTenantAdminInvitationParams{
		ID:        uuid.Must(uuid.NewV7()),
		TenantID:  tenantID,
		Email:     email,
		TokenHash: auth.HashToken(token),
		ExpiresAt: time.Now().Add(InvitationTTL),
		Role:      role,
	})
	if err != nil {
		return dbmodels.TenantAdminInvitation{}, fmt.Errorf("create tenant admin invitation: %w", err)
	}
	if err := enqueueMail(ctx, q, tenantID, invitation, token); err != nil {
		return dbmodels.TenantAdminInvitation{}, err
	}
	return invitation, nil
}

// InvitationParams names one invitation of a tenant.
type InvitationParams struct {
	TenantID     uuid.UUID
	InvitationID uuid.UUID
}

// ResendParams names the invitation to mail again.
type ResendParams struct {
	TenantID     uuid.UUID
	InvitationID uuid.UUID
	// AllowMail is asked as [InviteParams.AllowMail] is.
	AllowMail func(email string) error
}

// Resend gives a pending or expired invitation a new link and a new expiry
// inside tx, and queues the mail again. The row stays locked from the check to
// the update: rearming makes the invitation pending, so an acceptance landing
// in between would otherwise be undone and the invitee mailed a second link.
func Resend(ctx context.Context, tx *sql.Tx, p ResendParams) (dbmodels.TenantAdminInvitation, error) {
	q := dbmodels.New(tx)
	invitation, err := q.LockTenantAdminInvitationByIDForTenant(ctx, dbmodels.LockTenantAdminInvitationByIDForTenantParams{
		TenantID: p.TenantID,
		ID:       p.InvitationID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.TenantAdminInvitation{}, ErrInvitationNotFound
		}
		return dbmodels.TenantAdminInvitation{}, fmt.Errorf("lock tenant admin invitation: %w", err)
	}
	if invitation.AcceptedAt.Valid {
		return dbmodels.TenantAdminInvitation{}, ErrInvitationAccepted
	}
	if invitation.CanceledAt.Valid {
		return dbmodels.TenantAdminInvitation{}, ErrInvitationWasCanceled
	}
	if err := allowMail(p.AllowMail, invitation.Email); err != nil {
		return dbmodels.TenantAdminInvitation{}, err
	}
	return rearm(ctx, q, p.TenantID, invitation.Email, invitation.Role)
}

// Cancel withdraws an invitation that has not been accepted.
func Cancel(ctx context.Context, q dbmodels.Querier, p InvitationParams) (dbmodels.TenantAdminInvitation, error) {
	invitation, err := getInvitation(ctx, q, p)
	if err != nil {
		return dbmodels.TenantAdminInvitation{}, err
	}
	if invitation.AcceptedAt.Valid {
		return dbmodels.TenantAdminInvitation{}, ErrInvitationAccepted
	}
	canceled, err := q.CancelTenantAdminInvitation(ctx, dbmodels.CancelTenantAdminInvitationParams{
		TenantID: p.TenantID,
		ID:       invitation.ID,
	})
	if err != nil {
		return dbmodels.TenantAdminInvitation{}, fmt.Errorf("cancel tenant admin invitation: %w", err)
	}
	return canceled, nil
}

func allowMail(allow func(string) error, email string) error {
	if allow == nil {
		return nil
	}
	return allow(email)
}

func getInvitation(ctx context.Context, q dbmodels.Querier, p InvitationParams) (dbmodels.TenantAdminInvitation, error) {
	invitation, err := q.GetTenantAdminInvitationByIDForTenant(ctx, dbmodels.GetTenantAdminInvitationByIDForTenantParams{
		TenantID: p.TenantID,
		ID:       p.InvitationID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.TenantAdminInvitation{}, ErrInvitationNotFound
		}
		return dbmodels.TenantAdminInvitation{}, fmt.Errorf("get tenant admin invitation: %w", err)
	}
	return invitation, nil
}

// rearm gives the address's invitation a new link and expiry, granting role.
func rearm(ctx context.Context, q *dbmodels.Queries, tenantID uuid.UUID, email, role string) (dbmodels.TenantAdminInvitation, error) {
	token, err := newToken()
	if err != nil {
		return dbmodels.TenantAdminInvitation{}, err
	}
	invitation, err := q.UpdateTenantAdminInvitationForResend(ctx, dbmodels.UpdateTenantAdminInvitationForResendParams{
		TenantID:  tenantID,
		Email:     email,
		TokenHash: auth.HashToken(token),
		ExpiresAt: time.Now().Add(InvitationTTL),
		Role:      role,
	})
	if err != nil {
		return dbmodels.TenantAdminInvitation{}, fmt.Errorf("resend tenant admin invitation: %w", err)
	}
	if err := enqueueMail(ctx, q, tenantID, invitation, token); err != nil {
		return dbmodels.TenantAdminInvitation{}, err
	}
	return invitation, nil
}

func newToken() (string, error) {
	raw := make([]byte, 32)
	if _, err := crand.Read(raw); err != nil {
		return "", fmt.Errorf("generate invitation token: %w", err)
	}
	return hex.EncodeToString(raw), nil
}

func enqueueMail(ctx context.Context, q *dbmodels.Queries, tenantID uuid.UUID, invitation dbmodels.TenantAdminInvitation, token string) error {
	payload, err := json.Marshal(outbox.TenantAdminInvitationPayload{
		TenantID:     tenantID.String(),
		InvitationID: invitation.ID.String(),
		Token:        token,
	})
	if err != nil {
		return fmt.Errorf("marshal tenant admin invitation email event: %w", err)
	}
	_, err = q.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      outbox.EventTypeTenantAdminInvitationEmail,
		Payload:        payload,
		IdempotencyKey: fmt.Sprintf("tenant_admin_invitation_email:%s:%s", invitation.ID, auth.HashToken(token)),
		AvailableAt:    time.Now().UTC(),
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("enqueue tenant admin invitation email: %w", err)
	}
	return nil
}
