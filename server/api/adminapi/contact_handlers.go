package adminapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/contactreference"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

const (
	defaultContactMessageListLimit = int32(20)
	maxContactMessageListLimit     = int32(100)

	// Where a message stands, which is both ContactMessage.status and the
	// accepted values of the list filter. They are derived from handled_at and
	// assigned_to rather than stored, because whether a message has been dealt
	// with is the time it was dealt with and whether somebody is on it is who
	// that is: a column of its own could only drift from the two.
	contactMessageStatusUnhandled  = "unhandled"
	contactMessageStatusInProgress = "in_progress"
	contactMessageStatusHandled    = "handled"

	// The length contact_messages_staff_note_check enforces, in characters as
	// PostgreSQL counts them.
	maxContactMessageStaffNoteRunes = 4000

	// The length contact_message_entries_body_check enforces, which is the
	// bound of the reader's own message: an answer is held to what it answers.
	maxContactMessageReplyRunes = 4000

	// contact_message_entries.direction of an answer sent from the console.
	contactMessageEntryDirectionStaff = "staff"
)

// contactMessageRow is the single shape every contact message the console reads
// arrives in.
//
// The list queries and the single-message read select the same columns in the
// same order, so sqlc emits structurally identical row types; naming one of them
// lets a list row convert into it instead of being copied field by field.
type contactMessageRow = dbmodels.GetContactMessageByPublicIDForTenantRow

func contactMessageRowsFromDesc(rows []dbmodels.ListContactMessagesByCreatedAtDescRow) []contactMessageRow {
	mapped := make([]contactMessageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, contactMessageRow(row))
	}
	return mapped
}

func contactMessageRowsFromAsc(rows []dbmodels.ListContactMessagesByCreatedAtAscRow) []contactMessageRow {
	mapped := make([]contactMessageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, contactMessageRow(row))
	}
	return mapped
}

// contactMessageStatus derives where a message stands, by the same rule the
// list queries filter on.
//
// Handled wins over assigned: a message keeps its assignee once it is dealt
// with, and handled_by, not the assignee, records who dealt with it. Putting
// the message back clears handled_at alone, so it returns to in_progress for as
// long as it has an assignee.
func contactMessageStatus(row contactMessageRow) string {
	switch {
	case row.HandledAt.Valid:
		return contactMessageStatusHandled
	case row.AssignedTo.Valid:
		return contactMessageStatusInProgress
	default:
		return contactMessageStatusUnhandled
	}
}

// normalizeContactMessageStatusFilter accepts the three states and nothing else.
// An unrecognised filter is rejected rather than ignored: silently listing
// every message would answer a question the caller did not ask, and staff
// reading what they believe is their queue would see messages somebody has
// already answered.
func normalizeContactMessageStatusFilter(raw string) (sql.NullString, error) {
	status := strings.TrimSpace(raw)
	switch status {
	case "":
		return sql.NullString{}, nil
	case contactMessageStatusUnhandled, contactMessageStatusInProgress, contactMessageStatusHandled:
		return sql.NullString{String: status, Valid: true}, nil
	default:
		return sql.NullString{}, rpcerrors.NewFieldViolationError(
			connect.CodeInvalidArgument,
			errors.New("status is not a contact message status"),
			"status",
		)
	}
}

func contactMessageToProto(row contactMessageRow) *publiraadminv1.ContactMessage {
	message := &publiraadminv1.ContactMessage{
		Id:           row.ID.String(),
		PublicId:     row.PublicID,
		ReplyToEmail: row.ReplyToEmail,
		Subject:      row.Subject.String,
		Body:         row.Body,
		CreatedAt:    row.CreatedAt.UTC().Format(time.RFC3339),
		SenderName:   row.SenderName.String,
		Status:       contactMessageStatus(row),
		Reference:    row.Reference.String,
	}
	if row.HandledAt.Valid {
		message.HandledAt = row.HandledAt.Time.UTC().Format(time.RFC3339)
	}
	if row.UserID.Valid {
		message.SenderUserId = row.UserID.UUID.String()
		message.SenderPublicId = row.SenderPublicID.String
	}
	if row.AssignedTo.Valid {
		message.AssigneeUserId = row.AssignedTo.UUID.String()
		message.AssigneePublicId = row.AssigneePublicID.String
		message.AssigneeName = row.AssigneeName.String
	}
	message.StaffNote = row.StaffNote.String
	message.EntryCount = int32(row.EntryCount)
	return message
}

func contactMessageEntryToProto(row dbmodels.ListContactMessageEntriesRow) *publiraadminv1.ContactMessageEntry {
	entry := &publiraadminv1.ContactMessageEntry{
		Id:        row.ID.String(),
		Direction: row.Direction,
		Body:      row.Body,
		CreatedAt: row.CreatedAt.UTC().Format(time.RFC3339),
		FromEmail: row.FromEmail.String,
	}
	if row.AuthorID.Valid {
		entry.AuthorUserId = row.AuthorID.UUID.String()
		entry.AuthorPublicId = row.AuthorPublicID.String
		entry.AuthorName = row.AuthorName.String
	}
	return entry
}

// contactMessageDetail is one message as a read of that message answers it:
// the message, and the exchange under it. A list stops at the message, because
// the inbox shows whether a message was answered rather than what was said.
func (s *adminServer) contactMessageDetail(ctx context.Context, row contactMessageRow) (*publiraadminv1.ContactMessage, error) {
	entries, err := s.queriesFor(ctx).ListContactMessageEntries(ctx, dbmodels.ListContactMessageEntriesParams{
		TenantID:         row.TenantID,
		ContactMessageID: row.ID,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list the contact message entries", err, "tenant_id", row.TenantID.String(), "contact_message_id", row.ID.String())
	}
	message := contactMessageToProto(row)
	message.Entries = make([]*publiraadminv1.ContactMessageEntry, 0, len(entries))
	for _, entry := range entries {
		message.Entries = append(message.Entries, contactMessageEntryToProto(entry))
	}
	return message, nil
}

func (s *adminServer) contactMessagePage(
	ctx context.Context,
	tenantID uuid.UUID,
	status sql.NullString,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]contactMessageRow, error) {
	params := dbmodels.ListContactMessagesByCreatedAtDescParams{
		TenantID:        tenantID,
		Status:          status,
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		Limit:           limit,
	}
	if direction == pagination.Backward {
		rows, err := s.queriesFor(ctx).ListContactMessagesByCreatedAtAsc(ctx, dbmodels.ListContactMessagesByCreatedAtAscParams(params))
		if err != nil {
			return nil, err
		}
		return contactMessageRowsFromAsc(rows), nil
	}
	rows, err := s.queriesFor(ctx).ListContactMessagesByCreatedAtDesc(ctx, params)
	if err != nil {
		return nil, err
	}
	return contactMessageRowsFromDesc(rows), nil
}

// contactMessageLookupError reads a failed single-message read. A message of
// another tenant and one that never existed are a single not-found answer,
// which is also what row-level security would leave of the first.
func (s *adminServer) contactMessageLookupError(ctx context.Context, tenantID uuid.UUID, err error, identifier ...any) error {
	if errors.Is(err, sql.ErrNoRows) {
		return connect.NewError(connect.CodeNotFound, "contact message not found")
	}
	return s.internalDBError(ctx, "failed to get the contact message", err, append([]any{"tenant_id", tenantID.String()}, identifier...)...)
}

// loadContactMessageByPublicID reads the message a URL names.
func (s *adminServer) loadContactMessageByPublicID(ctx context.Context, tenantID uuid.UUID, publicID string) (contactMessageRow, error) {
	row, err := s.queriesFor(ctx).GetContactMessageByPublicIDForTenant(ctx, dbmodels.GetContactMessageByPublicIDForTenantParams{
		TenantID: tenantID,
		PublicID: publicID,
	})
	if err != nil {
		return contactMessageRow{}, s.contactMessageLookupError(ctx, tenantID, err, "contact_message_public_id", publicID)
	}
	return row, nil
}

// loadContactMessageByID reads the message an action addresses.
func (s *adminServer) loadContactMessageByID(ctx context.Context, tenantID, messageID uuid.UUID) (contactMessageRow, error) {
	row, err := s.queriesFor(ctx).GetContactMessageByIDForTenant(ctx, dbmodels.GetContactMessageByIDForTenantParams{
		TenantID: tenantID,
		ID:       messageID,
	})
	if err != nil {
		return contactMessageRow{}, s.contactMessageLookupError(ctx, tenantID, err, "contact_message_id", messageID.String())
	}
	return contactMessageRow(row), nil
}

// requiredContactMessageField reads the identifier a request names, which is
// required whichever of the two it is.
func requiredContactMessageField(raw, field string) (string, error) {
	value := strings.TrimSpace(raw)
	if value == "" {
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New(field+" is required"), field)
	}
	return value, nil
}

// requiredContactMessageID reads the primary key an action addresses a message
// by.
func requiredContactMessageID(raw string) (uuid.UUID, error) {
	value, err := requiredContactMessageField(raw, "contact_message_id")
	if err != nil {
		return uuid.Nil, err
	}
	id, err := uuid.Parse(value)
	if err != nil {
		return uuid.Nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("contact_message_id is not an identifier"), "contact_message_id")
	}
	return id, nil
}

// contactMessageUpdateError reads a failed update of one message, which finds
// no row for a message of another tenant exactly as for one that never existed.
func (s *adminServer) contactMessageUpdateError(ctx context.Context, tenantID, messageID uuid.UUID, err error, what string) error {
	if errors.Is(err, sql.ErrNoRows) {
		return connect.NewError(connect.CodeNotFound, "contact message not found")
	}
	return s.internalDBError(ctx, "failed to "+what, err, "tenant_id", tenantID.String(), "contact_message_id", messageID.String())
}

func contactMessageAuditEntry(
	ctx context.Context,
	sessionCtx rpcmiddleware.SessionContext,
	action, messagePublicID string,
) auditlog.TenantEntry {
	return auditlog.TenantEntry{
		TenantID:    sessionCtx.Tenant.ID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      action,
		TargetType:  "contact_message",
		TargetID:    messagePublicID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(ctx),
	}
}

// updateContactMessage runs update on a transaction and writes the entry of
// action on the message it changed before committing, so the change and the
// entry saying who made it commit together or not at all. what names the
// update in its error.
func (s *adminServer) updateContactMessage(
	ctx context.Context,
	sessionCtx rpcmiddleware.SessionContext,
	tenantID, messageID uuid.UUID,
	action, what string,
	update func(txq *dbmodels.Queries) (dbmodels.ContactMessage, error),
) error {
	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin a write transaction", err, "tenant_id", tenantID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	updated, err := update(txq)
	if err != nil {
		return s.contactMessageUpdateError(ctx, tenantID, messageID, err, what)
	}
	if err := s.writeChangeAudit(ctx, txq, contactMessageAuditEntry(ctx, sessionCtx, action, updated.PublicID)); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit a write transaction", err, "tenant_id", tenantID.String())
	}
	return nil
}

// ListContactMessages returns the messages readers sent the tenant, newest
// first.
func (s *adminServer) ListContactMessages(
	ctx context.Context,
	req *publiraadminv1.ListContactMessagesRequest,
) (*publiraadminv1.ListContactMessagesResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}

	status, err := normalizeContactMessageStatusFilter(req.Status)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultContactMessageListLimit, maxContactMessageListLimit)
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

	// One row past the page: its presence is what says another page exists.
	rows, err := s.contactMessagePage(ctx, tenant.ID, status, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list contact messages", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	messages := make([]*publiraadminv1.ContactMessage, 0, len(rows))
	for _, row := range rows {
		messages = append(messages, contactMessageToProto(row))
	}

	res := &publiraadminv1.ListContactMessagesResponse{Messages: messages}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = pagination.EncodeTimeUUID(pagination.Backward, rows[0].CreatedAt, rows[0].ID)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = pagination.EncodeTimeUUID(pagination.Forward, last.CreatedAt, last.ID)
		}
	// An empty page means the boundary row is gone. Hand back a token to where
	// the client came from, once, as proto/README.md asks of every list.
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = pagination.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = pagination.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}

	return res, nil
}

// GetContactMessage returns one message in full.
func (s *adminServer) GetContactMessage(
	ctx context.Context,
	req *publiraadminv1.GetContactMessageRequest,
) (*publiraadminv1.GetContactMessageResponse, error) {
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	publicID, err := requiredContactMessageField(req.PublicId, "public_id")
	if err != nil {
		return nil, err
	}
	row, err := s.loadContactMessageByPublicID(ctx, tenant.ID, publicID)
	if err != nil {
		return nil, err
	}
	message, err := s.contactMessageDetail(ctx, row)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.GetContactMessageResponse{Message: message}, nil
}

// GetContactMessageByReference returns in full the message a reader's reference
// names.
func (s *adminServer) GetContactMessageByReference(
	ctx context.Context,
	req *publiraadminv1.GetContactMessageByReferenceRequest,
) (*publiraadminv1.GetContactMessageByReferenceResponse, error) {
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	reference, ok := contactreference.Parse(req.Reference)
	if !ok {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("reference is not a contact message reference"), "reference")
	}
	row, err := s.queriesFor(ctx).GetContactMessageByReferenceForTenant(ctx, dbmodels.GetContactMessageByReferenceForTenantParams{
		TenantID:  tenant.ID,
		Reference: reference,
	})
	if err != nil {
		return nil, s.contactMessageLookupError(ctx, tenant.ID, err, "contact_message_reference", reference)
	}
	message, err := s.contactMessageDetail(ctx, contactMessageRow(row))
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.GetContactMessageByReferenceResponse{Message: message}, nil
}

// MarkContactMessageHandled records that staff have dealt with one message, or
// puts it back among the ones still waiting.
//
// The state is stated rather than toggled, so an inbox two members of staff are
// working at once cannot have one of them undo the other by pressing at the
// same moment.
func (s *adminServer) MarkContactMessageHandled(
	ctx context.Context,
	req *publiraadminv1.MarkContactMessageHandledRequest,
) (*publiraadminv1.MarkContactMessageHandledResponse, error) {
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	messageID, err := requiredContactMessageID(req.ContactMessageId)
	if err != nil {
		return nil, err
	}

	action := "contact_message_reopened"
	if req.Handled {
		action = "contact_message_handled"
	}
	if err := s.updateContactMessage(ctx, sessionCtx, tenant.ID, messageID, action, "mark the contact message", func(txq *dbmodels.Queries) (dbmodels.ContactMessage, error) {
		return txq.SetContactMessageHandledByIDForTenant(ctx, dbmodels.SetContactMessageHandledByIDForTenantParams{
			TenantID:  tenant.ID,
			ID:        messageID,
			Handled:   req.Handled,
			HandledBy: uuid.NullUUID{UUID: sessionCtx.User.ID, Valid: true},
		})
	}); err != nil {
		return nil, err
	}

	// Read back rather than project the update's own row: the answer describes
	// the stored message, sender included, which the update does not return.
	updated, err := s.loadContactMessageByID(ctx, tenant.ID, messageID)
	if err != nil {
		return nil, err
	}

	message, err := s.contactMessageDetail(ctx, updated)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.MarkContactMessageHandledResponse{Message: message}, nil
}

// contactMessageAssignee reads the account a request assigns a message to, or
// no account for an empty identifier, which clears the assignment.
func (s *adminServer) contactMessageAssignee(ctx context.Context, tenantID uuid.UUID, raw string) (uuid.NullUUID, error) {
	value := strings.TrimSpace(raw)
	if value == "" {
		return uuid.NullUUID{}, nil
	}
	// A malformed identifier, another tenant's account, a reader, and a member
	// who cannot open the inbox are one answer: none of them can take the
	// message.
	notAssignable := rpcerrors.NewFieldViolationError(
		connect.CodeInvalidArgument,
		errors.New("assignee_user_id is not an active tenant_admin of the tenant"),
		"assignee_user_id",
	)
	userID, err := uuid.Parse(value)
	if err != nil {
		return uuid.NullUUID{}, notAssignable
	}
	if _, err := s.queriesFor(ctx).GetContactMessageAssignableStaffForTenant(ctx, dbmodels.GetContactMessageAssignableStaffForTenantParams{
		TenantID: tenantID,
		UserID:   userID,
	}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return uuid.NullUUID{}, notAssignable
		}
		return uuid.NullUUID{}, s.internalDBError(ctx, "failed to look up the contact message assignee", err, "tenant_id", tenantID.String(), "assignee_user_id", userID.String())
	}
	return uuid.NullUUID{UUID: userID, Valid: true}, nil
}

// AssignContactMessage hands one message to a member of staff, moves it to
// another, or clears the assignment.
func (s *adminServer) AssignContactMessage(
	ctx context.Context,
	req *publiraadminv1.AssignContactMessageRequest,
) (*publiraadminv1.AssignContactMessageResponse, error) {
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	messageID, err := requiredContactMessageID(req.ContactMessageId)
	if err != nil {
		return nil, err
	}
	assignee, err := s.contactMessageAssignee(ctx, tenant.ID, req.AssigneeUserId)
	if err != nil {
		return nil, err
	}

	action := "contact_message_unassigned"
	if assignee.Valid {
		action = "contact_message_assigned"
	}
	if err := s.updateContactMessage(ctx, sessionCtx, tenant.ID, messageID, action, "assign the contact message", func(txq *dbmodels.Queries) (dbmodels.ContactMessage, error) {
		return txq.SetContactMessageAssigneeByIDForTenant(ctx, dbmodels.SetContactMessageAssigneeByIDForTenantParams{
			TenantID:   tenant.ID,
			ID:         messageID,
			AssignedTo: assignee,
		})
	}); err != nil {
		return nil, err
	}

	// Read back for the assignee's name, which the update does not return.
	updated, err := s.loadContactMessageByID(ctx, tenant.ID, messageID)
	if err != nil {
		return nil, err
	}

	message, err := s.contactMessageDetail(ctx, updated)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.AssignContactMessageResponse{Message: message}, nil
}

// UpdateContactMessageStaffNote saves, replaces, or clears the internal note on
// one message.
func (s *adminServer) UpdateContactMessageStaffNote(
	ctx context.Context,
	req *publiraadminv1.UpdateContactMessageStaffNoteRequest,
) (*publiraadminv1.UpdateContactMessageStaffNoteResponse, error) {
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	messageID, err := requiredContactMessageID(req.ContactMessageId)
	if err != nil {
		return nil, err
	}
	note := strings.TrimSpace(req.StaffNote)
	if utf8.RuneCountInString(note) > maxContactMessageStaffNoteRunes {
		return nil, rpcerrors.NewFieldViolationError(
			connect.CodeInvalidArgument,
			fmt.Errorf("the note must be at most %d characters", maxContactMessageStaffNoteRunes),
			"staff_note",
		)
	}

	if err := s.updateContactMessage(ctx, sessionCtx, tenant.ID, messageID, "contact_message_staff_note_updated", "update the contact message staff note", func(txq *dbmodels.Queries) (dbmodels.ContactMessage, error) {
		return txq.SetContactMessageStaffNoteByIDForTenant(ctx, dbmodels.SetContactMessageStaffNoteByIDForTenantParams{
			TenantID:  tenant.ID,
			ID:        messageID,
			StaffNote: sql.NullString{String: note, Valid: note != ""},
		})
	}); err != nil {
		return nil, err
	}

	updated, err := s.loadContactMessageByID(ctx, tenant.ID, messageID)
	if err != nil {
		return nil, err
	}

	message, err := s.contactMessageDetail(ctx, updated)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.UpdateContactMessageStaffNoteResponse{Message: message}, nil
}

// validateContactMessageReply reads the answer a request carries, by the rules
// the reader's own message is held to.
func validateContactMessageReply(raw string) (string, error) {
	body := strings.TrimSpace(raw)
	if body == "" {
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("an answer is required"), "body")
	}
	if utf8.RuneCountInString(body) > maxContactMessageReplyRunes {
		return "", rpcerrors.NewFieldViolationError(
			connect.CodeInvalidArgument,
			fmt.Errorf("the answer must be at most %d characters", maxContactMessageReplyRunes),
			"body",
		)
	}
	return body, nil
}

// storeContactMessageReply writes the answer, marks the message handled by its
// author, queues the mail that sends it, and writes the entry of the answer,
// all in one transaction: an answer nobody will send cannot be stored, no mail
// can go out for an answer that was never written, and neither stands without
// the entry saying who answered.
//
// The Message-ID is chosen here and stored with the entry, so the mail carries
// the same one however often the worker has to try it.
func (s *adminServer) storeContactMessageReply(
	ctx context.Context,
	tenant dbmodels.Tenant,
	sessionCtx rpcmiddleware.SessionContext,
	messageID uuid.UUID,
	body string,
) error {
	authorID := sessionCtx.User.ID
	entryID, err := uuid.NewV7()
	if err != nil {
		return s.internalError(ctx, "failed to generate the contact message entry id", err)
	}
	mailID, err := outbox.NewContactMessageReplyMessageID(tenant)
	if err != nil {
		return connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return s.internalDBError(ctx, "failed to begin a write transaction", err, "tenant_id", tenant.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	// The update goes first: it is what finds no row for a message of another
	// tenant or one that never existed, which the insert would report as a
	// foreign key violation instead.
	answered, err := txq.SetContactMessageHandledByIDForTenant(ctx, dbmodels.SetContactMessageHandledByIDForTenantParams{
		TenantID:  tenant.ID,
		ID:        messageID,
		Handled:   true,
		HandledBy: uuid.NullUUID{UUID: authorID, Valid: true},
	})
	if err != nil {
		return s.contactMessageUpdateError(ctx, tenant.ID, messageID, err, "mark the answered contact message")
	}
	// A message stored before references existed gets its own with its first
	// answer, whose mail is where the reader learns it.
	if !answered.Reference.Valid {
		reference, err := contactreference.New()
		if err != nil {
			return s.internalError(ctx, "failed to generate the contact message reference", err)
		}
		if _, err := txq.EnsureContactMessageReferenceByIDForTenant(ctx, dbmodels.EnsureContactMessageReferenceByIDForTenantParams{
			TenantID:  tenant.ID,
			ID:        messageID,
			Reference: reference,
		}); err != nil {
			return s.contactMessageUpdateError(ctx, tenant.ID, messageID, err, "give the contact message a reference")
		}
	}
	if _, err := txq.CreateContactMessageEntry(ctx, dbmodels.CreateContactMessageEntryParams{
		ID:               entryID,
		TenantID:         tenant.ID,
		ContactMessageID: messageID,
		Direction:        contactMessageEntryDirectionStaff,
		AuthorID:         uuid.NullUUID{UUID: authorID, Valid: true},
		Body:             body,
		MessageID:        sql.NullString{String: mailID, Valid: true},
	}); err != nil {
		return s.internalDBError(ctx, "failed to store the contact message answer", err, "tenant_id", tenant.ID.String(), "contact_message_id", messageID.String())
	}
	payload, err := json.Marshal(outbox.ContactMessageReplyEmailPayload{
		TenantID: tenant.ID.String(),
		EntryID:  entryID.String(),
	})
	if err != nil {
		return s.internalError(ctx, "failed to marshal the contact message reply email event", err)
	}
	if err := insertAdminOutboxEvent(ctx, txq, tenant.ID, outbox.EventTypeContactMessageReplyEmail, payload,
		outbox.ContactMessageReplyEmailIdempotencyKey(entryID)); err != nil {
		return s.internalDBError(ctx, "failed to queue the contact message reply email", err, "tenant_id", tenant.ID.String(), "contact_message_id", messageID.String())
	}
	// The entry names the message and not what was said: the answer is kept
	// under the message, where only the inbox's own staff can read it.
	if err := s.writeChangeAudit(ctx, txq, contactMessageAuditEntry(ctx, sessionCtx, "contact_message_replied", answered.PublicID)); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return s.internalDBError(ctx, "failed to commit a write transaction", err, "tenant_id", tenant.ID.String())
	}
	return nil
}

// ReplyToContactMessage sends the reader an answer from the console and keeps
// it under the message.
func (s *adminServer) ReplyToContactMessage(
	ctx context.Context,
	req *publiraadminv1.ReplyToContactMessageRequest,
) (*publiraadminv1.ReplyToContactMessageResponse, error) {
	sessionCtx, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	messageID, err := requiredContactMessageID(req.ContactMessageId)
	if err != nil {
		return nil, err
	}
	body, err := validateContactMessageReply(req.Body)
	if err != nil {
		return nil, err
	}

	// The answer goes to an address a reader typed, which the request proved
	// nothing about, so it spends the mail guard's allowances like every other
	// form that mails such an address. The message is read first because it is
	// what names the address, and because a message that does not exist sends
	// nothing and should cost nothing.
	answered, err := s.loadContactMessageByID(ctx, tenant.ID, messageID)
	if err != nil {
		return nil, err
	}
	if err := s.mail.Allow(ctx, tenant.ID.String(), answered.ReplyToEmail); err != nil {
		return nil, err
	}

	if err := s.storeContactMessageReply(ctx, tenant, sessionCtx, messageID, body); err != nil {
		return nil, err
	}

	updated, err := s.loadContactMessageByID(ctx, tenant.ID, messageID)
	if err != nil {
		return nil, err
	}

	message, err := s.contactMessageDetail(ctx, updated)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.ReplyToContactMessageResponse{Message: message}, nil
}
