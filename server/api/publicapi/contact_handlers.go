package publicapi

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/contactreference"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailaddress"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/outboxevent"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/publicid"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantwebhooks"
)

const (
	// The lengths the column checks enforce, applied here so a reader is told
	// which field is too long instead of meeting a constraint violation.
	//
	// The body is counted in Unicode code points rather than bytes, so the same
	// letter costs the same whatever script it is written in. The address is
	// counted in bytes because 254 is the length a mailbox may have.
	maxContactSubjectRunes = 200
	maxContactBodyRunes    = 4000
	maxContactReplyToBytes = 254

	// contactMessageRepeatWindow is how long a sender is refused the same message
	// to the same address. It is the window a reader resends in when the first
	// send looked as if it failed — a second press, a page reloaded on the
	// request — and short enough that a reader still waiting for an answer can
	// ask again later the same day.
	contactMessageRepeatWindow = time.Hour

	// contactClaimReleaseTimeout bounds giving a claim back once the request
	// that took it has ended.
	contactClaimReleaseTimeout = 5 * time.Second
)

// errContactCommitOutcomeUnknown marks a failed commit, the one failure of
// storeContactMessage after which the message may have been stored after all.
var errContactCommitOutcomeUnknown = errors.New("the contact message commit did not report its outcome")

// contactMessage is one submission after the request has been checked, with the
// optional subject already reduced to what is stored: nothing at all.
type contactMessage struct {
	replyToEmail string
	subject      sql.NullString
	body         string
}

// validateContactMessage normalises what is stored and rejects what the columns
// should never hold. Trimming happens before every length check, so trailing
// whitespace cannot push a message over a limit, and a field of nothing but
// whitespace is as empty as one of nothing at all.
func validateContactMessage(msg *publirav1.SubmitContactMessageRequest) (contactMessage, error) {
	replyTo := strings.TrimSpace(msg.ReplyToEmail)
	if replyTo == "" {
		return contactMessage{}, contactFieldError("reply_to_email", errors.New("a reply-to address is required"))
	}
	if len(replyTo) > maxContactReplyToBytes {
		return contactMessage{}, contactFieldError("reply_to_email", fmt.Errorf("the address must be at most %d bytes", maxContactReplyToBytes))
	}
	// A bare mailbox and nothing else: net/mail also accepts `Name <a@b>`, and a
	// display name the reader typed into an address field would be shown to
	// staff as the address to answer at.
	parsed, err := mail.ParseAddress(replyTo)
	if err != nil || parsed.Address != replyTo {
		return contactMessage{}, contactFieldError("reply_to_email", errors.New("the address is not a valid email address"))
	}

	body := strings.TrimSpace(msg.Body)
	if body == "" {
		return contactMessage{}, contactFieldError("body", errors.New("a message is required"))
	}
	if utf8.RuneCountInString(body) > maxContactBodyRunes {
		return contactMessage{}, contactFieldError("body", fmt.Errorf("the message must be at most %d characters", maxContactBodyRunes))
	}

	subject := strings.TrimSpace(msg.Subject)
	if utf8.RuneCountInString(subject) > maxContactSubjectRunes {
		return contactMessage{}, contactFieldError("subject", fmt.Errorf("the subject must be at most %d characters", maxContactSubjectRunes))
	}

	return contactMessage{
		replyToEmail: replyTo,
		subject:      sql.NullString{String: subject, Valid: subject != ""},
		body:         body,
	}, nil
}

func contactFieldError(field string, err error) error {
	return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, field)
}

// storeContactMessage writes the message and, in the same transaction, the
// events that tell the tenant's staff it arrived and acknowledge it to its
// sender, and the webhook event the tenant's endpoints are owed for it. One
// transaction, so a message nobody is told about cannot outlive the request
// that stored it, and no mail or webhook can announce a message that was never
// written. quoted says the acknowledgement may carry the message itself.
//
// The IDs and the reference are generated here rather than by the caller. The
// public ID's collision is resolved by retrying the insert, and inside a
// transaction that retry has to roll back to a savepoint, which is what
// publicid.InsertTx does.
func (s *apiServer) storeContactMessage(
	ctx context.Context,
	params dbmodels.CreateContactMessageParams,
	quoted bool,
) (dbmodels.ContactMessage, error) {
	id, err := uuid.NewV7()
	if err != nil {
		return dbmodels.ContactMessage{}, fmt.Errorf("generate contact message id: %w", err)
	}
	params.ID = id

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return dbmodels.ContactMessage{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)

	message, err := publicid.InsertTx(ctx, tx, func(publicID string) (dbmodels.ContactMessage, error) {
		reference, err := contactreference.New()
		if err != nil {
			return dbmodels.ContactMessage{}, err
		}
		params.PublicID = publicID
		params.Reference = sql.NullString{String: reference, Valid: true}
		return txq.CreateContactMessage(ctx, params)
	})
	if err != nil {
		return dbmodels.ContactMessage{}, err
	}
	if _, err := outboxevent.Queue(ctx, txq, outboxevent.Event{
		Type:     outbox.EventTypeContactMessageStaffEmail,
		TenantID: uuid.NullUUID{UUID: params.TenantID, Valid: true},
		Payload: outbox.ContactMessageStaffEmailPayload{
			TenantID:  params.TenantID.String(),
			MessageID: message.ID.String(),
		},
		IdempotencyKey: outbox.ContactMessageStaffEmailIdempotencyKey(message.ID),
	}); err != nil {
		return dbmodels.ContactMessage{}, err
	}
	if _, err := outboxevent.Queue(ctx, txq, outboxevent.Event{
		Type:     outbox.EventTypeContactMessageReceivedEmail,
		TenantID: uuid.NullUUID{UUID: params.TenantID, Valid: true},
		Payload: outbox.ContactMessageReceivedEmailPayload{
			TenantID:      params.TenantID.String(),
			MessageID:     message.ID.String(),
			QuotesMessage: quoted,
		},
		IdempotencyKey: outbox.ContactMessageReceivedEmailIdempotencyKey(message.ID),
	}); err != nil {
		return dbmodels.ContactMessage{}, err
	}
	if err := tenantwebhooks.QueueContactMessageReceived(ctx, txq, params.TenantID, message.ID); err != nil {
		return dbmodels.ContactMessage{}, err
	}
	if err := tx.Commit(); err != nil {
		return dbmodels.ContactMessage{}, fmt.Errorf("%w: %w", errContactCommitOutcomeUnknown, err)
	}
	return message, nil
}

// isConfirmedAddressOf reports whether address is the one user's account has
// confirmed. A nil user is a guest, who has none.
func isConfirmedAddressOf(user *dbmodels.User, address string) bool {
	return user != nil && user.EmailVerifiedAt.Valid &&
		emailaddress.Normalize(address) == emailaddress.Normalize(user.Email)
}

// repeatContactMessageKey names one sender repeating one message to one address
// at the tenant. The sender is the account when there is one, and otherwise the
// client the guest's allowance is charged to.
//
// The reply-to address is part of what is compared, so a reader who mistyped
// it can send the same message again to the address they meant. It reaches the
// key with the body as a digest, so the limiter holds nothing the reader wrote.
func repeatContactMessageKey(tenantID uuid.UUID, reader uuid.NullUUID, client, replyTo, body string) string {
	sender := "client:" + client
	if reader.Valid {
		sender = "user:" + reader.UUID.String()
	}
	digest := sha256.Sum256([]byte(replyTo + "\n" + body))
	return "contact.repeat:" + tenantID.String() + ":" + sender + ":" + hex.EncodeToString(digest[:])
}

// claimContactMessage takes the sender's place for one message, and refuses one
// they have already sent inside the window with already_exists: the staff have
// it, and storing it again would only mail them twice.
func (s *apiServer) claimContactMessage(ctx context.Context, key string) error {
	fresh, err := s.guards.limiter.Claim(ctx, key, contactMessageRepeatWindow)
	if err != nil {
		return s.internalError(ctx, "failed to claim the contact message", err)
	}
	if !fresh {
		return connect.NewError(connect.CodeAlreadyExists, "the same message was sent a moment ago")
	}
	return nil
}

// releaseContactClaim gives back a claim whose message was not stored. It runs
// apart from the request's cancellation: a request cancelled or timed out before
// the commit is one of the ways the store fails, and a removal sent on its
// context would never reach a shared store, leaving the reader refused for the
// window over a message nobody received.
func (s *apiServer) releaseContactClaim(ctx context.Context, key string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), contactClaimReleaseTimeout)
	defer cancel()
	s.guards.limiter.Release(ctx, key)
}

// SubmitContactMessage stores one message for the tenant's staff.
//
// A session is optional. A reader who cannot sign in is one of the people who
// needs to reach the tenant, so a guest may write; a reader who is signed in
// has their account attached, which is what lets staff tell a question about an
// account from one about the site. A session the API rejects sends the message
// as a guest's rather than refusing it: an expired session or a suspended
// account is often what the reader is writing about.
//
// The same message sent again to the same address inside
// contactMessageRepeatWindow is refused with already_exists rather than stored
// twice.
//
// The sender is mailed an acknowledgement at the reply-to address. Unless that
// is the confirmed address of the account that sent the message, nothing says
// it is the sender's, so the mail guard is charged for it and the mail quotes
// nothing they wrote.
func (s *apiServer) SubmitContactMessage(
	ctx context.Context,
	req *publirav1.SubmitContactMessageRequest,
) (*publirav1.SubmitContactMessageResponse, error) {
	tenant, user, err := s.optionalUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	var reader uuid.NullUUID
	if user != nil {
		reader = uuid.NullUUID{UUID: user.ID, Valid: true}
	}
	message, err := validateContactMessage(req)
	if err != nil {
		return nil, err
	}

	// The client's allowance is charged whoever is asking, because it is the only
	// one a sender signed in to nothing spends. The account's goes on top of it
	// rather than instead of it, so signing up does not widen what one client may
	// send.
	if err := s.chargeClientAction(ctx, actionSubmitContactMessageFromClient, tenant.ID); err != nil {
		return nil, err
	}
	if reader.Valid {
		if err := s.chargeReaderAction(ctx, actionSubmitContactMessage, tenant.ID, reader.UUID); err != nil {
			return nil, err
		}
	}

	// Claimed before it is written, so two requests carrying the same message
	// cannot both find nothing to repeat.
	repeatKey := repeatContactMessageKey(tenant.ID, reader, clientip.RateKeyFromContext(ctx), message.replyToEmail, message.body)
	if err := s.claimContactMessage(ctx, repeatKey); err != nil {
		return nil, err
	}

	// Charged after the claim, since a repeated message mails nobody, and the
	// claim is given back on a refusal, which stores nothing.
	ownAddress := isConfirmedAddressOf(user, message.replyToEmail)
	if !ownAddress {
		if err := s.mail.Allow(ctx, tenant.ID.String(), message.replyToEmail); err != nil {
			s.releaseContactClaim(ctx, repeatKey)
			return nil, err
		}
	}

	stored, err := s.storeContactMessage(ctx, dbmodels.CreateContactMessageParams{
		TenantID:     tenant.ID,
		UserID:       reader,
		ReplyToEmail: message.replyToEmail,
		Subject:      message.subject,
		Body:         message.body,
	}, ownAddress)
	if err != nil {
		// A failure before the commit rolled the transaction back, so nothing was
		// stored and the reader may send the message again straight away. After a
		// failed commit the message may be stored, and the claim stands: a reader
		// held off for the window is the lesser wrong than staff mailed twice.
		if !errors.Is(err, errContactCommitOutcomeUnknown) {
			s.releaseContactClaim(ctx, repeatKey)
		}
		return nil, s.internalDBError(ctx, "failed to store the contact message", err, "tenant_id", tenant.ID.String())
	}

	return noStorePrivateResponse(ctx, &publirav1.SubmitContactMessageResponse{Reference: stored.Reference.String}), nil
}
