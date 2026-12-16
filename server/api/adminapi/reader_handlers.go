package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/ageverification"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/platformconfig"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantmembers"
	"github.com/publira/publira/server/internal/tenanttz"
)

const (
	defaultReaderListLimit = int32(20)
	maxReaderListLimit     = int32(100)
)

// readerRow is the single shape every account the readers screen reads arrives
// in: the list queries and the single read select the same columns in the same
// order. A staff account is one of them, with the role it holds.
type readerRow = dbmodels.GetTenantReaderByPublicIDRow

// normalizeReaderStatusFilter accepts the three stored account states and
// nothing else, so a typo never widens the list to every reader.
func normalizeReaderStatusFilter(raw string) (sql.NullString, error) {
	status := strings.TrimSpace(raw)
	switch status {
	case "":
		return sql.NullString{}, nil
	case "active", "suspended", "inactive":
		return sql.NullString{String: status, Valid: true}, nil
	default:
		return sql.NullString{}, rpcerrors.NewFieldViolationError(
			connect.CodeInvalidArgument,
			errors.New("status is not a reader status"),
			"status",
		)
	}
}

// readerListFilters holds the optional narrowing of the reader list in the
// shape the keyset queries accept.
type readerListFilters struct {
	ids    []uuid.UUID
	query  sql.NullString
	status sql.NullString
}

// key names the filtered list a cursor points into, so a token issued for
// another filter is refused.
func (filters readerListFilters) key() pagination.ListKey {
	return pagination.NewListKey("created_at_desc").
		Value("query", filters.query.String).
		Value("status", filters.status.String).
		Values("reader_ids", uuidStrings(filters.ids))
}

// maxReaderIDsFilter bounds the reader_ids filter at the most readers one
// page answers, which is as many as a screen reads back at once.
const maxReaderIDsFilter = int(maxReaderListLimit)

// readerIDsFilter reads the reader_ids filter, refusing a value that is not a
// primary key rather than matching nothing for it. Repeated ids count once.
func readerIDsFilter(values []string) ([]uuid.UUID, error) {
	if len(values) > maxReaderIDsFilter {
		return nil, rpcerrors.NewFieldViolationError(
			connect.CodeInvalidArgument,
			fmt.Errorf("reader_ids names more than %d readers", maxReaderIDsFilter),
			"reader_ids",
		)
	}
	ids := make([]uuid.UUID, 0, len(values))
	seen := make(map[uuid.UUID]struct{}, len(values))
	for _, value := range values {
		id, err := uuid.Parse(strings.TrimSpace(value))
		if err != nil {
			return nil, rpcerrors.NewFieldViolationError(
				connect.CodeInvalidArgument,
				errors.New("reader_ids contains a value that is not an identifier"),
				"reader_ids",
			)
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return nil, nil
	}
	return ids, nil
}

// adminReader projects one account for the readers screen, with the icon it
// shows out of icons, which userIcons read for the page it is on.
func adminReader(row readerRow, icons map[uuid.UUID]protomapper.UserIcon) *publiraadminv1.AdminReader {
	return &publiraadminv1.AdminReader{
		Id:                row.ID.String(),
		PublicId:          row.PublicID,
		Name:              row.Name,
		Email:             row.Email,
		Status:            row.Status,
		CreatedAt:         row.CreatedAt.UTC().Format(time.RFC3339),
		EmailVerifiedAt:   formatOptionalTime(row.EmailVerifiedAt),
		BirthDate:         formatOptionalBirthDate(row.BirthDate),
		Role:              row.Role,
		IconImageVariants: icons[row.ID].Variants,
	}
}

func formatOptionalBirthDate(birthDate sql.NullTime) string {
	if !birthDate.Valid {
		return ""
	}
	return ageverification.FormatBirthDate(birthDate.Time)
}

// readerPage runs the keyset query for one page. The list reads newest first,
// so a backward page is scanned by the ascending query and put back into display
// order by pagination.Page.
func (s *adminServer) readerPage(
	ctx context.Context,
	tenantID uuid.UUID,
	filters readerListFilters,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]readerRow, error) {
	params := dbmodels.ListTenantReadersDescParams{
		TenantID:        uuid.NullUUID{UUID: tenantID, Valid: true},
		Query:           filters.query,
		Status:          filters.status,
		Ids:             filters.ids,
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		Limit:           limit,
	}
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListTenantReadersAsc(ctx, dbmodels.ListTenantReadersAscParams(params))
		if err != nil {
			return nil, err
		}
		mapped := make([]readerRow, 0, len(rows))
		for _, row := range rows {
			mapped = append(mapped, readerRow(row))
		}
		return mapped, nil
	}
	rows, err := queries.ListTenantReadersDesc(ctx, params)
	if err != nil {
		return nil, err
	}
	mapped := make([]readerRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, readerRow(row))
	}
	return mapped, nil
}

// ListReaders returns every account of the tenant, staff included, newest
// first. The rows carry each account's email, so only a tenant admin may read
// them.
func (s *adminServer) ListReaders(
	ctx context.Context,
	req *publiraadminv1.ListReadersRequest,
) (*publiraadminv1.ListReadersResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	status, err := normalizeReaderStatusFilter(req.Status)
	if err != nil {
		return nil, err
	}
	ids, err := readerIDsFilter(req.ReaderIds)
	if err != nil {
		return nil, err
	}
	query := strings.TrimSpace(req.Query)
	filters := readerListFilters{
		ids:    ids,
		query:  sql.NullString{String: query, Valid: query != ""},
		status: status,
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultReaderListLimit, maxReaderListLimit)
	cursor, err := pagination.Decode(req.Token)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "token is invalid")
	}
	listKey := filters.key()
	var keys pagination.TimeUUIDKeys
	if !cursor.IsZero() {
		keys, err = listKey.DecodeTimeUUID(cursor)
		if err != nil {
			return nil, rpcerrors.NewPageTokenError(err)
		}
	}

	// One row past the page: its presence is what says another page exists.
	rows, err := s.readerPage(ctx, tenant.ID, filters, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list readers", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	readerIDs := make([]uuid.UUID, 0, len(rows))
	for _, row := range rows {
		readerIDs = appendIconUserID(readerIDs, row.ID)
	}
	icons, err := userIcons(ctx, s.queriesFor(ctx), tenant.ID, readerIDs)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list reader icons", err, "tenant_id", tenant.ID.String())
	}
	readers := make([]*publiraadminv1.AdminReader, 0, len(rows))
	for _, row := range rows {
		readers = append(readers, adminReader(row, icons))
	}

	res := &publiraadminv1.ListReadersResponse{Readers: readers}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = listKey.EncodeTimeUUID(pagination.Backward, rows[0].CreatedAt, rows[0].ID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = listKey.EncodeTimeUUID(pagination.Forward, last.CreatedAt, last.ID)
		}
	// An empty page means the boundary row is gone. Hand back a token to where
	// the client came from, once, as proto/README.md asks of every list.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = listKey.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = listKey.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}

	return res, nil
}

// GetReader reads one account of the tenant, gated like ListReaders.
func (s *adminServer) GetReader(
	ctx context.Context,
	req *publiraadminv1.GetReaderRequest,
) (*publiraadminv1.GetReaderResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	publicID, err := readerPublicIDArg(req.PublicId)
	if err != nil {
		return nil, err
	}
	row, err := s.tenantReader(ctx, tenant.ID, publicID)
	if err != nil {
		return nil, err
	}
	reader, err := adminReaderDetail(ctx, s.queriesFor(ctx), tenant.ID, row)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read the reader icon", err, "tenant_id", tenant.ID.String())
	}

	return &publiraadminv1.GetReaderResponse{Reader: reader}, nil
}

func readerPublicIDArg(raw string) (string, error) {
	publicID := strings.TrimSpace(raw)
	if publicID == "" {
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("public_id is required"), "public_id")
	}
	return publicID, nil
}

func readerIDArg(raw string) (uuid.UUID, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return uuid.Nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("reader_id is required"), "reader_id")
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("reader_id must be a UUID"), "reader_id")
	}
	return id, nil
}

func (s *adminServer) tenantReaderByID(ctx context.Context, tenantID, readerID uuid.UUID) (readerRow, error) {
	row, err := s.queriesFor(ctx).GetTenantReaderByID(ctx, dbmodels.GetTenantReaderByIDParams{
		TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
		ID:       readerID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return readerRow{}, readerNotFoundError()
		}
		return readerRow{}, s.internalDBError(ctx, "failed to get reader", err, "tenant_id", tenantID.String())
	}
	return readerRow(row), nil
}

func (s *adminServer) tenantReader(ctx context.Context, tenantID uuid.UUID, publicID string) (readerRow, error) {
	row, err := s.queriesFor(ctx).GetTenantReaderByPublicID(ctx, dbmodels.GetTenantReaderByPublicIDParams{
		TenantID: uuid.NullUUID{UUID: tenantID, Valid: true},
		PublicID: publicID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return readerRow{}, readerNotFoundError()
		}
		return readerRow{}, s.internalDBError(ctx, "failed to get reader", err, "tenant_id", tenantID.String())
	}
	return row, nil
}

func readerNotFoundError() error {
	return connect.NewError(connect.CodeNotFound, "reader not found")
}

// errReaderUnchanged is what a reader action's write returns when its statement
// matched no row, so the transaction rolls back without an audit entry.
var errReaderUnchanged = errors.New("reader unchanged")

// changeReader commits a reader action and its audit entry together, because a
// retried action records nothing and so cannot make up for a dropped entry.
func (s *adminServer) changeReader(
	ctx context.Context,
	sessionCtx rpcmiddleware.SessionContext,
	action string,
	readerID uuid.UUID,
	write func(tx *sql.Tx, queries *dbmodels.Queries) (string, error),
) error {
	tenantID := sessionCtx.Tenant.ID.String()
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin reader transaction", err, "tenant_id", tenantID, "action", action)
	}
	defer tx.Rollback() //nolint:errcheck

	queries := dbmodels.New(tx)
	readerPublicID, err := write(tx, queries)
	if err != nil {
		var connectErr *connect.Error
		if errors.As(err, &connectErr) {
			return connectErr
		}
		if errors.Is(err, sql.ErrNoRows) {
			return errReaderUnchanged
		}
		return s.internalDBError(ctx, "failed to change reader", err, "tenant_id", tenantID, "action", action, "reader_id", readerID.String())
	}
	if err := auditlog.WriteTenant(ctx, queries, s.logger, auditlog.TenantEntry{
		TenantID:    sessionCtx.Tenant.ID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      action,
		TargetType:  "user",
		TargetID:    readerPublicID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(ctx),
	}); err != nil {
		return s.internalDBError(ctx, "failed to record reader action", err, "tenant_id", tenantID, "action", action, "reader_id", readerID.String())
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit reader action", err, "tenant_id", tenantID, "action", action, "reader_id", readerID.String())
	}
	return nil
}

// refuseOwnAccount refuses an administrator suspending or deleting the account
// they are signed in with: the session it ends or the account it removes is
// the one making the request.
func refuseOwnAccount(sessionCtx rpcmiddleware.SessionContext, readerID uuid.UUID) error {
	if readerID != sessionCtx.User.ID {
		return nil
	}
	return rpcerrors.NewErrorInfoError(
		connect.CodeFailedPrecondition,
		errors.New("an administrator cannot suspend or delete their own account"),
		rpcerrors.ReasonOwnAccount,
	)
}

// keepAnAdmin refuses taking away the tenant's last active tenant_admin, which
// the members screen refuses the same way. Staff are listed on the readers
// screen, so this is what keeps the tenant from being locked out.
func keepAnAdmin(ctx context.Context, tx *sql.Tx, tenantID, readerID uuid.UUID) error {
	err := tenantmembers.KeepAnAdminBeside(ctx, tx, tenantID, readerID)
	if errors.Is(err, tenantmembers.ErrLastAdmin) {
		return rpcerrors.NewErrorInfoError(
			connect.CodeFailedPrecondition,
			errors.New("the tenant's last active tenant_admin cannot be suspended or deleted"),
			rpcerrors.ReasonLastTenantAdmin,
		)
	}
	return err
}

// SuspendReader suspends an account of the tenant. The credentials_version bump
// in the same statement is what keeps a token issued before the suspension
// refused after UnsuspendReader. Neither the caller's own account nor the
// tenant's last active tenant_admin can be suspended.
func (s *adminServer) SuspendReader(
	ctx context.Context,
	req *publiraadminv1.SuspendReaderRequest,
) (*publiraadminv1.SuspendReaderResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	readerID, err := readerIDArg(req.ReaderId)
	if err != nil {
		return nil, err
	}

	if err := refuseOwnAccount(sessionCtx, readerID); err != nil {
		return nil, err
	}

	var reader *publiraadminv1.AdminReader
	err = s.changeReader(ctx, sessionCtx, "reader_suspended", readerID, func(tx *sql.Tx, queries *dbmodels.Queries) (string, error) {
		if err := keepAnAdmin(ctx, tx, tenant.ID, readerID); err != nil {
			return "", err
		}
		updated, err := queries.SuspendTenantReader(ctx, dbmodels.SuspendTenantReaderParams{
			TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
			ID:       readerID,
		})
		if err != nil {
			return "", err
		}
		reader, err = adminReaderDetail(ctx, queries, tenant.ID, readerRow(updated))
		return updated.PublicID, err
	})
	if errors.Is(err, errReaderUnchanged) {
		// Either no such reader or one already suspended; the read tells which.
		row, err := s.tenantReaderByID(ctx, tenant.ID, readerID)
		if err != nil {
			return nil, err
		}
		unchanged, err := adminReaderDetail(ctx, s.queriesFor(ctx), tenant.ID, row)
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to read the reader icon", err, "tenant_id", tenant.ID.String(), "reader_id", readerID.String())
		}
		return &publiraadminv1.SuspendReaderResponse{Reader: unchanged}, nil
	}
	if err != nil {
		return nil, err
	}

	return &publiraadminv1.SuspendReaderResponse{Reader: reader}, nil
}

// UnsuspendReader lifts a suspension of a reader of the tenant.
func (s *adminServer) UnsuspendReader(
	ctx context.Context,
	req *publiraadminv1.UnsuspendReaderRequest,
) (*publiraadminv1.UnsuspendReaderResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	readerID, err := readerIDArg(req.ReaderId)
	if err != nil {
		return nil, err
	}

	var reader *publiraadminv1.AdminReader
	err = s.changeReader(ctx, sessionCtx, "reader_unsuspended", readerID, func(_ *sql.Tx, queries *dbmodels.Queries) (string, error) {
		updated, err := queries.UnsuspendTenantReader(ctx, dbmodels.UnsuspendTenantReaderParams{
			TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
			ID:       readerID,
		})
		if err != nil {
			return "", err
		}
		reader, err = adminReaderDetail(ctx, queries, tenant.ID, readerRow(updated))
		return updated.PublicID, err
	})
	if errors.Is(err, errReaderUnchanged) {
		// Either no such reader or one who is not suspended; the read tells which.
		row, err := s.tenantReaderByID(ctx, tenant.ID, readerID)
		if err != nil {
			return nil, err
		}
		unchanged, err := adminReaderDetail(ctx, s.queriesFor(ctx), tenant.ID, row)
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to read the reader icon", err, "tenant_id", tenant.ID.String(), "reader_id", readerID.String())
		}
		return &publiraadminv1.UnsuspendReaderResponse{Reader: unchanged}, nil
	}
	if err != nil {
		return nil, err
	}

	return &publiraadminv1.UnsuspendReaderResponse{Reader: reader}, nil
}

// SetReaderBirthDate sets or clears a reader's birth date. The age gates read
// the stored date on every request, so nothing issued before the change needs
// revoking.
func (s *adminServer) SetReaderBirthDate(
	ctx context.Context,
	req *publiraadminv1.SetReaderBirthDateRequest,
) (*publiraadminv1.SetReaderBirthDateResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	readerID, err := readerIDArg(req.ReaderId)
	if err != nil {
		return nil, err
	}

	var birthDate sql.NullTime
	action := "reader_birth_date_cleared"
	if raw := strings.TrimSpace(req.BirthDate); raw != "" {
		today, err := s.tenantToday(ctx, tenant)
		if err != nil {
			return nil, s.internalError(ctx, "failed to resolve the tenant calendar day", err, "tenant_id", tenant.ID.String())
		}
		parsed, err := ageverification.ParseBirthDate(raw, today)
		if err != nil {
			return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "birth_date")
		}
		birthDate = sql.NullTime{Time: parsed, Valid: true}
		action = "reader_birth_date_changed"
	}

	var reader *publiraadminv1.AdminReader
	err = s.changeReader(ctx, sessionCtx, action, readerID, func(_ *sql.Tx, queries *dbmodels.Queries) (string, error) {
		updated, err := queries.SetTenantReaderBirthDate(ctx, dbmodels.SetTenantReaderBirthDateParams{
			BirthDate: birthDate,
			TenantID:  uuid.NullUUID{UUID: tenant.ID, Valid: true},
			ID:        readerID,
		})
		if err != nil {
			return "", err
		}
		reader, err = adminReaderDetail(ctx, queries, tenant.ID, readerRow(updated))
		return updated.PublicID, err
	})
	if errors.Is(err, errReaderUnchanged) {
		// Either no such reader or one whose date is already this; the read
		// tells which.
		row, err := s.tenantReaderByID(ctx, tenant.ID, readerID)
		if err != nil {
			return nil, err
		}
		unchanged, err := adminReaderDetail(ctx, s.queriesFor(ctx), tenant.ID, row)
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to read the reader icon", err, "tenant_id", tenant.ID.String(), "reader_id", readerID.String())
		}
		return &publiraadminv1.SetReaderBirthDateResponse{Reader: unchanged}, nil
	}
	if err != nil {
		return nil, err
	}

	return &publiraadminv1.SetReaderBirthDateResponse{Reader: reader}, nil
}

// tenantToday is the calendar day the tenant is living through, which is what
// the storefront counts a reader's age against and so what bounds a date.
func (s *adminServer) tenantToday(ctx context.Context, tenant dbmodels.Tenant) (time.Time, error) {
	zone := tenanttz.Resolve(tenant.Timezone, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx)))
	location, err := time.LoadLocation(zone)
	if err != nil {
		return time.Time{}, fmt.Errorf("load tenant time zone %q: %w", zone, err)
	}
	return ageverification.Today(time.Now(), location), nil
}

// DeleteReader deletes an account of the tenant with the same statement
// DeleteMe ends in, so the rows that go with the account are decided by the
// same foreign keys: a staff account's roles go with it, and the audit entries
// and page versions that name it stay with what the schema keeps of it. It is
// refused for the caller's own account and the tenant's last active
// tenant_admin, as SuspendReader is.
func (s *adminServer) DeleteReader(
	ctx context.Context,
	req *publiraadminv1.DeleteReaderRequest,
) (*publiraadminv1.DeleteReaderResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	readerID, err := readerIDArg(req.ReaderId)
	if err != nil {
		return nil, err
	}

	if err := refuseOwnAccount(sessionCtx, readerID); err != nil {
		return nil, err
	}

	var deleted dbmodels.DeleteTenantReaderRow
	err = s.changeReader(ctx, sessionCtx, "reader_deleted", readerID, func(tx *sql.Tx, queries *dbmodels.Queries) (string, error) {
		if err := keepAnAdmin(ctx, tx, tenant.ID, readerID); err != nil {
			return "", err
		}
		// Queued before the delete takes the links with the account and leaves
		// the subscriptions naming no one; a reader the delete does not find
		// rolls the queue back with it.
		if err := outbox.QueueAppleSignInTokenRevocationsForUser(ctx, queries, tenant.ID, readerID); err != nil {
			return "", err
		}
		if err := outbox.QueueSubscriptionCancellationsForUser(ctx, queries, tenant.ID, readerID); err != nil {
			return "", err
		}
		deleted, err = queries.DeleteTenantReader(ctx, dbmodels.DeleteTenantReaderParams{
			TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
			ID:       readerID,
		})
		return deleted.PublicID, err
	})
	if errors.Is(err, errReaderUnchanged) {
		return nil, readerNotFoundError()
	}
	if err != nil {
		return nil, err
	}

	return &publiraadminv1.DeleteReaderResponse{PublicId: deleted.PublicID, ReaderId: deleted.ID.String()}, nil
}
