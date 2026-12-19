package platformapi

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/mailguard"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

const (
	defaultOperatorListLimit = 20
	maxOperatorListLimit     = 100
)

type operatorPageRow struct {
	ID        uuid.UUID
	PublicID  string
	Email     string
	Name      string
	Role      string
	Status    string
	CreatedAt time.Time
}

func toOperatorPage[T any](rows []T, convert func(T) operatorPageRow) []operatorPageRow {
	page := make([]operatorPageRow, len(rows))
	for index, row := range rows {
		page[index] = convert(row)
	}
	return page
}

func operatorPageFromAsc(row dbmodels.ListPlatformOperatorsAscRow) operatorPageRow {
	return operatorPageRow{
		ID: row.ID, PublicID: row.PublicID, Email: row.Email, Name: row.Name,
		Role: row.Role, Status: row.Status, CreatedAt: row.CreatedAt,
	}
}

func operatorPageFromDesc(row dbmodels.ListPlatformOperatorsDescRow) operatorPageRow {
	return operatorPageRow{
		ID: row.ID, PublicID: row.PublicID, Email: row.Email, Name: row.Name,
		Role: row.Role, Status: row.Status, CreatedAt: row.CreatedAt,
	}
}

func normalizePlatformOperatorRole(rawRole string) (string, bool) {
	role := strings.TrimSpace(rawRole)
	switch role {
	case rolePlatformSuperAdmin:
		return rolePlatformSuperAdmin, true
	case rolePlatformOperator:
		return rolePlatformOperator, true
	case auth.RolePlatformAuditor:
		return auth.RolePlatformAuditor, true
	default:
		return "", false
	}
}

func operatorToProto(id uuid.UUID, publicID, name, email, role, status string, createdAt string) *publirasplatformv1.PlatformOperator {
	return &publirasplatformv1.PlatformOperator{
		Id:        id.String(),
		PublicId:  publicID,
		Name:      name,
		Email:     email,
		Role:      role,
		Status:    status,
		CreatedAt: createdAt,
	}
}

func listOperatorRowToProto(row operatorPageRow) *publirasplatformv1.PlatformOperator {
	return operatorToProto(
		row.ID,
		row.PublicID,
		row.Name,
		row.Email,
		row.Role,
		row.Status,
		row.CreatedAt.UTC().Format("2006-01-02T15:04:05Z"),
	)
}

func getOperatorRowToProto(row dbmodels.GetPlatformOperatorByIDRow) *publirasplatformv1.PlatformOperator {
	return operatorToProto(
		row.ID,
		row.PublicID,
		row.Name,
		row.Email,
		row.Role,
		row.Status,
		row.CreatedAt.UTC().Format("2006-01-02T15:04:05Z"),
	)
}

func parseOperatorID(raw string) (uuid.UUID, error) {
	id := strings.TrimSpace(raw)
	if id == "" {
		return uuid.Nil, connect.NewError(connect.CodeInvalidArgument, "operator_id is required")
	}
	parsed, err := uuid.Parse(id)
	if err != nil {
		return uuid.Nil, connect.NewError(connect.CodeInvalidArgument, "operator_id is not an identifier")
	}
	return parsed, nil
}

// writeOperatorEntry files action on the operator under actor, on q, the
// transaction that makes the change, so the change and its entry commit
// together or not at all: an entry left to the asynchronous recorder can be
// dropped once the change has already committed.
func (s *platformServer) writeOperatorEntry(ctx context.Context, q auditlog.Querier, actor platformActor, action string, operatorID uuid.UUID, reason string) error {
	if err := auditlog.WritePlatform(ctx, q, s.logger, actor.audit(ctx).Entry(auditlog.PlatformEntry{
		Action:     action,
		TargetType: "operator",
		TargetID:   operatorID.String(),
		Outcome:    auditlog.OutcomeSuccess,
		Reason:     reason,
	})); err != nil {
		return s.internalDBError(ctx, "failed to write the operator audit entry", err, "action", action, "platform_user_id", operatorID.String())
	}
	return nil
}

// operatorRoleReason is the reason an entry that gives an operator a role
// records: the role given, and on a change the role it replaced, so the log
// alone tells which way the operator's privileges moved.
func operatorRoleReason(previous, role string) string {
	if previous == "" {
		return "role=" + role
	}
	return "role=" + previous + "->" + role
}

func createOperatorPassword() (string, error) {
	raw := make([]byte, 24)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}

func ensurePlatformSuperAdmin(role string) error {
	if role != rolePlatformSuperAdmin {
		return connect.NewError(connect.CodePermissionDenied, "platform super admin role required")
	}
	return nil
}

// lockOperator takes the platform's operator lock for the rest of the
// transaction and only then reads the operator, so the role and status a
// change acts on are the ones every earlier change committed, and two super
// admins demoting, suspending, or deactivating each other at once cannot both
// see the other one left.
func (s *platformServer) lockOperator(ctx context.Context, txq *dbmodels.Queries, operatorID uuid.UUID) (dbmodels.GetPlatformOperatorByIDRow, error) {
	if err := txq.LockPlatformOperators(ctx); err != nil {
		return dbmodels.GetPlatformOperatorByIDRow{}, s.internalDBError(ctx, "failed to lock operators", err)
	}
	operator, err := txq.GetPlatformOperatorByID(ctx, operatorID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return dbmodels.GetPlatformOperatorByIDRow{}, connect.NewError(connect.CodeNotFound, "operator not found")
		}
		return dbmodels.GetPlatformOperatorByIDRow{}, s.internalDBError(ctx, "failed to get operator", err, "platform_user_id", operatorID.String())
	}
	return operator, nil
}

// keepASuperAdminBeside refuses a change that takes the operator's role or
// account away when the operator is the last active platform_super_admin.
// Adding operators and giving them roles needs a super admin, and nothing
// outside the Platform Console can make one, so a platform left without one
// cannot recover. The caller holds the lock lockOperator takes.
func (s *platformServer) keepASuperAdminBeside(ctx context.Context, txq *dbmodels.Queries, operator dbmodels.GetPlatformOperatorByIDRow) error {
	if operator.Role != rolePlatformSuperAdmin || operator.Status != userStatusActive {
		return nil
	}
	others, err := txq.CountOtherActivePlatformSuperAdmins(ctx, operator.ID)
	if err != nil {
		return s.internalDBError(ctx, "failed to count the other active super admins", err, "platform_user_id", operator.ID.String())
	}
	if others == 0 {
		return connect.NewError(connect.CodeFailedPrecondition, "the platform must keep an active super admin")
	}
	return nil
}

func (s *platformServer) ListOperators(
	ctx context.Context,
	req *publirasplatformv1.ListOperatorsRequest,
) (*publirasplatformv1.ListOperatorsResponse, error) {
	if _, err := s.requirePlatformActor(ctx, rpcmiddleware.RequestHeader(ctx)); err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultOperatorListLimit, maxOperatorListLimit)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = pagination.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
		}
	}

	rows, err := s.operatorPage(ctx, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list operators", err)
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	resp := &publirasplatformv1.ListOperatorsResponse{
		Operators: make([]*publirasplatformv1.PlatformOperator, len(rows)),
	}
	for index, row := range rows {
		resp.Operators[index] = listOperatorRowToProto(row)
	}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			resp.PreviousToken = pagination.EncodeTimeUUID(pagination.Backward, rows[0].CreatedAt, rows[0].ID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			resp.NextToken = pagination.EncodeTimeUUID(pagination.Forward, last.CreatedAt, last.ID)
		}
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		resp.PreviousToken = pagination.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		resp.NextToken = pagination.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}
	return resp, nil
}

func (s *platformServer) operatorPage(
	ctx context.Context,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]operatorPageRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListPlatformOperatorsAsc(ctx, dbmodels.ListPlatformOperatorsAscParams{
			CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorInclusive: keys.Inclusive,
			CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			Limit:           limit,
		})
		if err != nil {
			return nil, err
		}

		return toOperatorPage(rows, operatorPageFromAsc), nil
	}

	rows, err := queries.ListPlatformOperatorsDesc(ctx, dbmodels.ListPlatformOperatorsDescParams{
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		Limit:           limit,
	})
	if err != nil {
		return nil, err
	}

	return toOperatorPage(rows, operatorPageFromDesc), nil
}

func (s *platformServer) GetOperator(
	ctx context.Context,
	req *publirasplatformv1.GetOperatorRequest,
) (*publirasplatformv1.GetOperatorResponse, error) {
	if _, err := s.requirePlatformActor(ctx, rpcmiddleware.RequestHeader(ctx)); err != nil {
		return nil, err
	}

	publicID := strings.TrimSpace(req.PublicId)
	if publicID == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "public_id is required")
	}

	operator, err := s.queriesFor(ctx).GetPlatformOperatorByPublicID(ctx, publicID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "operator not found")
		}
		return nil, s.internalDBError(ctx, "failed to get operator", err, "public_id", publicID)
	}

	return &publirasplatformv1.GetOperatorResponse{
		Operator: getOperatorRowToProto(dbmodels.GetPlatformOperatorByIDRow(operator)),
	}, nil
}

func (s *platformServer) CreateOperator(
	ctx context.Context,
	req *publirasplatformv1.CreateOperatorRequest,
) (*publirasplatformv1.CreateOperatorResponse, error) {
	actor, err := s.requirePlatformWriteActor(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := ensurePlatformSuperAdmin(actor.Role); err != nil {
		return nil, err
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "name is required")
	}
	if strings.TrimSpace(req.Email) == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, "email is required")
	}
	address, err := emailaddress.Parse(req.Email)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid email address")
	}
	email := emailaddress.Normalize(address)
	role, ok := normalizePlatformOperatorRole(req.Role)
	if !ok {
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid role")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin create operator transaction", err)
	}
	defer tx.Rollback() //nolint:errcheck

	txq := dbmodels.New(tx)

	user, err := txq.GetPlatformUserByEmail(ctx, email)
	existing := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to get platform user by email", err)
	}
	if existing {
		roles, err := txq.ListPlatformUserRoles(ctx, user.ID)
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to list platform user roles", err, "platform_user_id", user.ID.String())
		}
		if len(roles) > 0 {
			return nil, connect.NewError(connect.CodeAlreadyExists, "operator already exists")
		}
	}

	// Adding an operator mails an address nobody has confirmed, so it is charged
	// like an invitation is. The charge follows the lookup above: an address that
	// already holds a role is refused without being mailed, and must not spend
	// its allowance either.
	if err := s.mail.Allow(ctx, mailguard.PlatformScope, email); err != nil {
		return nil, err
	}

	if !existing {
		password, err := createOperatorPassword()
		if err != nil {
			return nil, s.internalError(ctx, "failed to create an initial operator password", err)
		}
		passwordHash, err := auth.HashPassword(password)
		if err != nil {
			return nil, s.internalError(ctx, "failed to hash an initial operator password", err)
		}
		userID, err := uuid.NewV7()
		if err != nil {
			return nil, s.internalError(ctx, "failed to generate an operator ID", err)
		}
		user, err = publicid.InsertTx(ctx, tx, func(publicID string) (dbmodels.PlatformUser, error) {
			return txq.CreatePlatformUser(ctx, dbmodels.CreatePlatformUserParams{
				ID:           userID,
				PublicID:     publicID,
				Email:        email,
				PasswordHash: passwordHash,
				Name:         name,
			})
		})
		if err != nil {
			if dberr.IsUniqueViolation(err) {
				return nil, connect.NewError(connect.CodeAlreadyExists, "email already exists")
			}
			return nil, s.internalDBError(ctx, "failed to create platform user", err)
		}
	}

	roleID := uuid.Must(uuid.NewV7())
	_, err = txq.CreatePlatformUserRole(ctx, dbmodels.CreatePlatformUserRoleParams{
		ID:             roleID,
		PlatformUserID: user.ID,
		Role:           role,
	})
	if err != nil {
		if dberr.IsUniqueViolation(err) {
			return nil, connect.NewError(connect.CodeAlreadyExists, "operator role already exists")
		}
		return nil, s.internalDBError(ctx, "failed to create platform user role", err, "platform_user_id", user.ID.String())
	}

	// A new account's password is one nobody is told, so its mail carries the
	// link that sets the first one. An account that already existed keeps the
	// password it has, and is only told it can now sign in.
	if existing {
		err = enqueuePlatformOperatorRoleGrantedEmail(ctx, txq, user.ID, roleID)
	} else {
		err = queuePlatformPasswordResetRequest(ctx, txq, outbox.PlatformPasswordResetRequestPayload{
			Email:   email,
			Purpose: outbox.PlatformPasswordLinkOperatorAdded,
		})
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to enqueue operator added email", err, "platform_user_id", user.ID.String())
	}

	operator, err := txq.GetPlatformOperatorByID(ctx, user.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get created operator", err, "platform_user_id", user.ID.String())
	}

	if err := s.writeOperatorEntry(ctx, txq, actor, "operator_created", operator.ID, operatorRoleReason("", role)); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit create operator", err, "platform_user_id", user.ID.String())
	}

	return &publirasplatformv1.CreateOperatorResponse{
		Operator: getOperatorRowToProto(operator),
	}, nil
}

func (s *platformServer) UpdateOperatorRole(
	ctx context.Context,
	req *publirasplatformv1.UpdateOperatorRoleRequest,
) (*publirasplatformv1.UpdateOperatorRoleResponse, error) {
	actor, err := s.requirePlatformWriteActor(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := ensurePlatformSuperAdmin(actor.Role); err != nil {
		return nil, err
	}

	operatorID, err := parseOperatorID(req.OperatorId)
	if err != nil {
		return nil, err
	}
	role, ok := normalizePlatformOperatorRole(req.Role)
	if !ok {
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid role")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin update operator role transaction", err)
	}
	defer tx.Rollback() //nolint:errcheck

	txq := dbmodels.New(tx)

	operator, err := s.lockOperator(ctx, txq, operatorID)
	if err != nil {
		return nil, err
	}
	if operator.ID == actor.UserID && role != rolePlatformSuperAdmin {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "cannot demote yourself")
	}
	if role != rolePlatformSuperAdmin {
		if err := s.keepASuperAdminBeside(ctx, txq, operator); err != nil {
			return nil, err
		}
	}

	if err := txq.DeletePlatformUserRolesByPlatformUserID(ctx, operator.ID); err != nil {
		return nil, s.internalDBError(ctx, "failed to delete platform user roles", err, "platform_user_id", operator.ID.String())
	}
	_, err = txq.CreatePlatformUserRole(ctx, dbmodels.CreatePlatformUserRoleParams{
		ID:             uuid.Must(uuid.NewV7()),
		PlatformUserID: operator.ID,
		Role:           role,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to create platform user role", err, "platform_user_id", operator.ID.String())
	}

	updated, err := txq.GetPlatformOperatorByID(ctx, operator.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get updated operator", err, "platform_user_id", operator.ID.String())
	}

	if err := s.writeOperatorEntry(ctx, txq, actor, "operator_updated", updated.ID, operatorRoleReason(operator.Role, role)); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit update operator role", err, "platform_user_id", operator.ID.String())
	}

	return &publirasplatformv1.UpdateOperatorRoleResponse{
		Operator: getOperatorRowToProto(updated),
	}, nil
}

func (s *platformServer) SuspendOperator(
	ctx context.Context,
	req *publirasplatformv1.SuspendOperatorRequest,
) (*publirasplatformv1.SuspendOperatorResponse, error) {
	actor, err := s.requirePlatformWriteActor(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := ensurePlatformSuperAdmin(actor.Role); err != nil {
		return nil, err
	}

	operatorID, err := parseOperatorID(req.OperatorId)
	if err != nil {
		return nil, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin suspend operator transaction", err)
	}
	defer tx.Rollback() //nolint:errcheck

	txq := dbmodels.New(tx)

	operator, err := s.lockOperator(ctx, txq, operatorID)
	if err != nil {
		return nil, err
	}
	if operator.ID == actor.UserID {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "cannot suspend yourself")
	}
	if operator.Status != userStatusActive {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "operator is not active")
	}
	if err := s.keepASuperAdminBeside(ctx, txq, operator); err != nil {
		return nil, err
	}

	updatedUser, err := txq.UpdatePlatformUserStatusByID(ctx, dbmodels.UpdatePlatformUserStatusByIDParams{
		ID:     operator.ID,
		Status: userStatusSuspended,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to suspend operator", err, "platform_user_id", operator.ID.String())
	}
	if _, err := txq.BumpPlatformUserCredentialsVersion(ctx, updatedUser.ID); err != nil {
		return nil, s.internalDBError(ctx, "failed to bump operator credentials version", err, "platform_user_id", updatedUser.ID.String())
	}

	updated, err := txq.GetPlatformOperatorByID(ctx, operator.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get suspended operator", err, "platform_user_id", operator.ID.String())
	}

	if err := s.writeOperatorEntry(ctx, txq, actor, "operator_suspended", updated.ID, ""); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit suspend operator", err, "platform_user_id", operator.ID.String())
	}

	return &publirasplatformv1.SuspendOperatorResponse{
		Operator: getOperatorRowToProto(updated),
	}, nil
}

func (s *platformServer) UnsuspendOperator(
	ctx context.Context,
	req *publirasplatformv1.UnsuspendOperatorRequest,
) (*publirasplatformv1.UnsuspendOperatorResponse, error) {
	actor, err := s.requirePlatformWriteActor(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := ensurePlatformSuperAdmin(actor.Role); err != nil {
		return nil, err
	}

	operatorID, err := parseOperatorID(req.OperatorId)
	if err != nil {
		return nil, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin unsuspend operator transaction", err)
	}
	defer tx.Rollback() //nolint:errcheck

	txq := dbmodels.New(tx)

	operator, err := s.lockOperator(ctx, txq, operatorID)
	if err != nil {
		return nil, err
	}
	if operator.Status != userStatusSuspended {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "operator is not suspended")
	}

	_, err = txq.UpdatePlatformUserStatusByID(ctx, dbmodels.UpdatePlatformUserStatusByIDParams{
		ID:     operator.ID,
		Status: userStatusActive,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to unsuspend operator", err, "platform_user_id", operator.ID.String())
	}

	updated, err := txq.GetPlatformOperatorByID(ctx, operator.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get unsuspended operator", err, "platform_user_id", operator.ID.String())
	}

	if err := s.writeOperatorEntry(ctx, txq, actor, "operator_unsuspended", updated.ID, ""); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit unsuspend operator", err, "platform_user_id", operator.ID.String())
	}

	return &publirasplatformv1.UnsuspendOperatorResponse{
		Operator: getOperatorRowToProto(updated),
	}, nil
}

func (s *platformServer) DeactivateOperator(
	ctx context.Context,
	req *publirasplatformv1.DeactivateOperatorRequest,
) (*publirasplatformv1.DeactivateOperatorResponse, error) {
	actor, err := s.requirePlatformWriteActor(ctx, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := ensurePlatformSuperAdmin(actor.Role); err != nil {
		return nil, err
	}

	operatorID, err := parseOperatorID(req.OperatorId)
	if err != nil {
		return nil, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin deactivate operator transaction", err)
	}
	defer tx.Rollback() //nolint:errcheck

	txq := dbmodels.New(tx)

	operator, err := s.lockOperator(ctx, txq, operatorID)
	if err != nil {
		return nil, err
	}
	if operator.ID == actor.UserID {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "cannot deactivate yourself")
	}
	if operator.Status == userStatusInactive {
		return nil, connect.NewError(connect.CodeFailedPrecondition, "operator is already inactive")
	}
	if err := s.keepASuperAdminBeside(ctx, txq, operator); err != nil {
		return nil, err
	}

	updatedUser, err := txq.UpdatePlatformUserStatusByID(ctx, dbmodels.UpdatePlatformUserStatusByIDParams{
		ID:     operator.ID,
		Status: userStatusInactive,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to deactivate operator", err, "platform_user_id", operator.ID.String())
	}
	if _, err := txq.BumpPlatformUserCredentialsVersion(ctx, updatedUser.ID); err != nil {
		return nil, s.internalDBError(ctx, "failed to bump operator credentials version", err, "platform_user_id", updatedUser.ID.String())
	}

	updated, err := txq.GetPlatformOperatorByID(ctx, operator.ID)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get deactivated operator", err, "platform_user_id", operator.ID.String())
	}

	if err := s.writeOperatorEntry(ctx, txq, actor, "operator_deactivated", updated.ID, ""); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit deactivate operator", err, "platform_user_id", operator.ID.String())
	}

	return &publirasplatformv1.DeactivateOperatorResponse{
		Operator: getOperatorRowToProto(updated),
	}, nil
}
