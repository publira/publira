package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/apitime"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/publishepisodes"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

// maxEpisodeReviewCommentLength bounds what a Tenant admin writes with a
// decision, in characters: room for a list of fixes, and short enough to
// travel whole in the mail that tells the submitter.
const maxEpisodeReviewCommentLength = 2000

// maxListedEpisodeReviews is the most rounds ListEpisodeReviews answers. It
// bounds the answer rather than the rounds an episode may have, since refusing
// to open one would keep the episode from being published. A Tenant admin
// decides every round but the open one, so an episode never gets near it.
const maxListedEpisodeReviews = 100

const (
	defaultEpisodesInReviewPageSize int32 = 20
	maxEpisodesInReviewPageSize     int32 = 100
)

// The episode_listings.review_state and episode_reviews.decision values.
const (
	episodeReviewInReview = "in_review"
	episodeReviewApproved = "approved"
	episodeReviewReturned = "returned"
)

func episodeReviewStateFromStored(stored string) (publiratypesv1.EpisodeReviewState, error) {
	switch stored {
	case episodeReviewInReview:
		return publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW, nil
	case episodeReviewApproved:
		return publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_APPROVED, nil
	case episodeReviewReturned:
		return publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_RETURNED, nil
	default:
		return publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_UNSPECIFIED, fmt.Errorf("unknown episode review state %q", stored)
	}
}

// episodeReviewStateFilter is the stored state ListEpisodes narrows to, and
// the empty string for no filter.
func episodeReviewStateFilter(state publiratypesv1.EpisodeReviewState) (string, error) {
	switch state {
	case publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_UNSPECIFIED:
		return "", nil
	case publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW:
		return episodeReviewInReview, nil
	case publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_APPROVED:
		return episodeReviewApproved, nil
	case publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_RETURNED:
		return episodeReviewReturned, nil
	default:
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("review_state is not a known state"), "review_state")
	}
}

// episodeReviewComment trims a decision's comment and refuses one past the
// limit. required is a return, which has to say what to fix.
func episodeReviewComment(comment string, required bool) (sql.NullString, error) {
	trimmed := strings.TrimSpace(comment)
	if trimmed == "" {
		if required {
			return sql.NullString{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("comment is required"), "comment")
		}
		return sql.NullString{}, nil
	}
	if utf8.RuneCountInString(trimmed) > maxEpisodeReviewCommentLength {
		return sql.NullString{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("comment must be at most %d characters", maxEpisodeReviewCommentLength), "comment")
	}
	return sql.NullString{String: trimmed, Valid: true}, nil
}

// fillEpisodeDetails puts onto each episode what a console answer carries of
// it beyond its own row: its eye-catch, and where it stands in review.
func (s *adminServer) fillEpisodeDetails(ctx context.Context, tenantID uuid.UUID, episodes ...*publiratypesv1.Episode) error {
	if err := s.fillEpisodeEyeCatches(ctx, tenantID, episodes...); err != nil {
		return err
	}
	return s.fillEpisodeReviews(ctx, tenantID, episodes...)
}

// fillEpisodeReviews sets Episode.review on each episode a round was ever
// opened for, from its latest round.
func (s *adminServer) fillEpisodeReviews(ctx context.Context, tenantID uuid.UUID, episodes ...*publiratypesv1.Episode) error {
	if len(episodes) == 0 {
		return nil
	}
	ids, err := protomapper.EpisodeIDs(episodes)
	if err != nil {
		return s.internalError(ctx, "episode response carries an id that is not one", err, "tenant_id", tenantID.String())
	}
	rows, err := s.queriesFor(ctx).ListLatestEpisodeReviewsByEpisodeIDs(ctx, dbmodels.ListLatestEpisodeReviewsByEpisodeIDsParams{
		TenantID:   tenantID,
		EpisodeIds: ids,
	})
	if err != nil {
		return s.internalDBError(ctx, "failed to list episode reviews", err, "tenant_id", tenantID.String())
	}
	reviews := make(map[string]*publiratypesv1.EpisodeReview, len(rows))
	for _, row := range rows {
		state, err := episodeReviewStateFromStored(row.ReviewState)
		if err != nil {
			return s.internalError(ctx, "episode holds a review state this build does not know", err, "tenant_id", tenantID.String(), "episode_id", row.EpisodeID.String())
		}
		reviews[row.EpisodeID.String()] = &publiratypesv1.EpisodeReview{
			State:       state,
			SubmittedAt: apitime.Format(row.SubmittedAt),
			DecidedAt:   formatOptionalTime(row.DecidedAt),
			Comment:     row.Comment.String,
		}
	}
	for _, episode := range episodes {
		episode.Review = reviews[episode.Id]
	}
	return nil
}

// consoleEpisode answers one episode in the shape the console's episode writes
// respond with.
func (s *adminServer) consoleEpisode(ctx context.Context, tenantID, episodeID uuid.UUID) (*publiratypesv1.Episode, error) {
	row, err := s.queriesFor(ctx).GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenantID, ID: episodeID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode", err, "tenant_id", tenantID.String(), "episode_id", episodeID.String())
	}
	episode := protomapper.EpisodeFromGetEpisodeByIDForTenantRow(row)
	if err := setEpisodeAvailability(episode, row.Availability); err != nil {
		return nil, s.internalError(ctx, "episode holds an availability this build does not know", err, "tenant_id", tenantID.String(), "episode_public_id", row.PublicID)
	}
	if _, err := episodePurchaseAvailability(episode, row.PurchaseAvailability, row.ResolvedPurchaseAvailability); err != nil {
		return nil, s.internalError(ctx, "episode holds a purchase availability this build does not know", err, "tenant_id", tenantID.String(), "episode_public_id", row.PublicID)
	}
	if err := s.fillEpisodeDetails(ctx, tenantID, episode); err != nil {
		return nil, err
	}
	return episode, nil
}

// writeEpisodeReviewAudit records a review step on the querier txCtx carries,
// so the step and its entry commit together.
func (s *adminServer) writeEpisodeReviewAudit(txCtx context.Context, tenantID uuid.UUID, action, episodePublicID string) error {
	session, ok := rpcmiddleware.SessionContextFromContext(txCtx)
	if !ok {
		return nil
	}
	if err := auditlog.WriteTenant(txCtx, s.queriesFor(txCtx), s.logger, auditlog.TenantEntry{
		TenantID:    tenantID,
		ActorUserID: session.User.ID,
		ActorRole:   session.Role,
		Action:      action,
		TargetType:  "episode",
		TargetID:    episodePublicID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	}); err != nil {
		return s.internalDBError(txCtx, "failed to record the audit entry of an episode review", err, "tenant_id", tenantID.String(), "action", action)
	}
	return nil
}

// sessionUserID is the caller's account, which a round names as its submitter
// or its decider.
func sessionUserID(ctx context.Context) uuid.NullUUID {
	session, ok := rpcmiddleware.SessionContextFromContext(ctx)
	if !ok || session.Unattended() {
		return uuid.NullUUID{}
	}
	return uuid.NullUUID{UUID: session.User.ID, Valid: true}
}

// openEpisodeReview puts an episode in review in the caller's name, in the
// transaction txCtx carries. An episode already in review is left as it is:
// its round is still open, and a second save is the same submission.
func (s *adminServer) openEpisodeReview(txCtx context.Context, tenantID uuid.UUID, listing dbmodels.LockEpisodeListingForReviewRow) error {
	if listing.ReviewState.String == episodeReviewInReview {
		return nil
	}
	q := s.queriesFor(txCtx)
	reviewID, err := q.OpenEpisodeReview(txCtx, dbmodels.OpenEpisodeReviewParams{
		TenantID:          tenantID,
		EpisodeID:         listing.EpisodeID,
		SubmittedByUserID: sessionUserID(txCtx),
	})
	opened := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return s.internalDBError(txCtx, "failed to open an episode review", err, "tenant_id", tenantID.String(), "episode_id", listing.EpisodeID.String())
	}
	if err := q.SetEpisodeListingReviewState(txCtx, dbmodels.SetEpisodeListingReviewStateParams{
		TenantID:    tenantID,
		EpisodeID:   listing.EpisodeID,
		ReviewState: sql.NullString{String: episodeReviewInReview, Valid: true},
	}); err != nil {
		return s.internalDBError(txCtx, "failed to put an episode in review", err, "tenant_id", tenantID.String(), "episode_id", listing.EpisodeID.String())
	}
	if err := s.writeEpisodeReviewAudit(txCtx, tenantID, "episode_review_submitted", listing.EpisodePublicID); err != nil {
		return err
	}
	if !opened {
		return nil
	}
	return s.queueEpisodeReviewNotification(txCtx, outbox.EventTypeEpisodeReviewSubmittedNotification, tenantID, reviewID)
}

// queueEpisodeReviewNotification owes the notice of a review step in the
// step's transaction.
func (s *adminServer) queueEpisodeReviewNotification(txCtx context.Context, eventType string, tenantID, reviewID uuid.UUID) error {
	if err := outbox.QueueEpisodeReviewNotification(txCtx, s.queriesFor(txCtx), eventType, tenantID, reviewID); err != nil {
		return s.internalDBError(txCtx, "failed to queue the notification of an episode review", err, "tenant_id", tenantID.String(), "event_type", eventType, "review_id", reviewID.String())
	}
	return nil
}

// notifyEpisodeReviewSubmitter owes the notice of a decision to whoever
// submitted the round, unless that is the person deciding, who already knows; a
// round opened in no one's name has nobody to tell.
func (s *adminServer) notifyEpisodeReviewSubmitter(txCtx context.Context, eventType string, tenantID uuid.UUID, round dbmodels.DecideEpisodeReviewRow, decider uuid.NullUUID) error {
	if !round.SubmittedByUserID.Valid || round.SubmittedByUserID == decider {
		return nil
	}
	return s.queueEpisodeReviewNotification(txCtx, eventType, tenantID, round.ID)
}

// reopenEpisodeReview takes back the approval of an episode an edit has just
// changed, in the edit's transaction, so what is published is what a Tenant
// admin approved. It changes nothing for an episode that is not approved, or
// belongs to a tenant that does not require review.
//
// A published episode is not reviewed again, so while its tenant requires
// review the edit is refused unless a Tenant admin makes it: the change would
// otherwise reach readers without anyone approving it.
func (s *adminServer) reopenEpisodeReview(txCtx context.Context, tenantID, episodeID uuid.UUID) error {
	_, err := s.reopenEpisodeReviews(txCtx, tenantID, []uuid.UUID{episodeID})
	return err
}

// reopenEpisodeReviews is reopenEpisodeReview for every episode one edit
// changed, in one statement. It reports whether it took any approval back: an
// episode no longer approved is no longer the series' next one, so an edit
// that drops no cache of its own owes [episodeRevalidateTags] then.
func (s *adminServer) reopenEpisodeReviews(txCtx context.Context, tenantID uuid.UUID, episodeIDs []uuid.UUID) (bool, error) {
	if err := s.refusePublishedEpisodeEdit(txCtx, tenantID, episodeIDs); err != nil {
		return false, err
	}
	reopened, err := s.queriesFor(txCtx).ReopenApprovedEpisodeReviews(txCtx, dbmodels.ReopenApprovedEpisodeReviewsParams{
		TenantID:          tenantID,
		EpisodeIds:        episodeIDs,
		SubmittedByUserID: sessionUserID(txCtx),
	})
	if err != nil {
		return false, s.internalDBError(txCtx, "failed to take back the approval of an edited episode", err, "tenant_id", tenantID.String())
	}
	for _, round := range reopened {
		if err := s.writeEpisodeReviewAudit(txCtx, tenantID, "episode_review_submitted", round.EpisodePublicID); err != nil {
			return false, err
		}
		if err := s.queueEpisodeReviewNotification(txCtx, outbox.EventTypeEpisodeReviewSubmittedNotification, tenantID, round.ReviewID); err != nil {
			return false, err
		}
	}
	return len(reopened) > 0, nil
}

// editHeldToReview reports whether the caller's edits answer to the tenant's
// review: the tenant requires it, and the caller is not a Tenant admin, the one
// who would approve them. An API key is not one, whatever its scopes.
func (s *adminServer) editHeldToReview(txCtx context.Context, tenantID uuid.UUID) (bool, error) {
	if session, ok := rpcmiddleware.SessionContextFromContext(txCtx); ok && !session.Unattended() && session.Role == auth.RoleTenantAdmin {
		return false, nil
	}
	return s.episodeReviewRequired(txCtx, tenantID)
}

// refusePublishedEpisodeEdit refuses an edit to a published episode while the
// tenant requires review, unless a Tenant admin makes it.
func (s *adminServer) refusePublishedEpisodeEdit(txCtx context.Context, tenantID uuid.UUID, episodeIDs []uuid.UUID) error {
	held, err := s.editHeldToReview(txCtx, tenantID)
	if err != nil || !held {
		return err
	}
	listings, err := s.queriesFor(txCtx).LockEpisodeListingsForEdit(txCtx, dbmodels.LockEpisodeListingsForEditParams{
		TenantID:   tenantID,
		EpisodeIds: episodeIDs,
	})
	if err != nil {
		return s.internalDBError(txCtx, "failed to lock the listings of edited episodes", err, "tenant_id", tenantID.String())
	}
	for _, listing := range listings {
		if listing.Status == "published" {
			return connect.NewError(connect.CodePermissionDenied, "tenant admin role required to change a published episode while review is required")
		}
	}
	return nil
}

// refuseSeriesFreeRuleEdit refuses a change to one of a series' free-reading
// rules while the tenant requires review, unless a Tenant admin makes it. A
// rule opens the series' episodes as they are published, those already out
// included, so no single episode's approval covers it.
func (s *adminServer) refuseSeriesFreeRuleEdit(txCtx context.Context, tenantID uuid.UUID) error {
	held, err := s.editHeldToReview(txCtx, tenantID)
	if err != nil || !held {
		return err
	}
	return connect.NewError(connect.CodePermissionDenied, "tenant admin role required to change a series' free-reading rules while review is required")
}

// lockEpisodeListingForReview locks the listing a review step acts on, and
// answers not_found for an episode the tenant does not have.
func (s *adminServer) lockEpisodeListingForReview(txCtx context.Context, tenantID, episodeID uuid.UUID) (dbmodels.LockEpisodeListingForReviewRow, error) {
	listing, err := s.queriesFor(txCtx).LockEpisodeListingForReview(txCtx, dbmodels.LockEpisodeListingForReviewParams{
		TenantID:  tenantID,
		EpisodeID: episodeID,
	})
	if errors.Is(err, sql.ErrNoRows) {
		return listing, connect.NewError(connect.CodeNotFound, "episode not found")
	}
	if err != nil {
		return listing, s.internalDBError(txCtx, "failed to lock the episode listing for review", err, "tenant_id", tenantID.String(), "episode_id", episodeID.String())
	}
	return listing, nil
}

func (s *adminServer) episodeReviewRequired(txCtx context.Context, tenantID uuid.UUID) (bool, error) {
	required, err := s.queriesFor(txCtx).GetTenantEpisodeReviewRequired(txCtx, tenantID)
	if err != nil {
		return false, s.internalDBError(txCtx, "failed to read whether the tenant requires episode review", err, "tenant_id", tenantID.String())
	}
	return required, nil
}

func (s *adminServer) SubmitEpisodeForReview(
	ctx context.Context,
	req *publiraadminv1.SubmitEpisodeForReviewRequest,
) (*publiraadminv1.SubmitEpisodeForReviewResponse, error) {
	if _, err := s.requireTenantEditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}

	// Nothing a reader sees changes, so there is no cache to drop.
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		required, err := s.episodeReviewRequired(txCtx, tenant.ID)
		if err != nil {
			return nil, err
		}
		if !required {
			return nil, connect.NewError(connect.CodeFailedPrecondition, "the tenant does not require episode review")
		}
		listing, err := s.lockEpisodeListingForReview(txCtx, tenant.ID, episodeID)
		if err != nil {
			return nil, err
		}
		switch {
		case listing.Status == "published":
			return nil, connect.NewError(connect.CodeFailedPrecondition, "a published episode is not reviewed")
		case !listing.ScheduledAt.Valid:
			return nil, connect.NewError(connect.CodeFailedPrecondition, "an episode without a publication time cannot be submitted for review")
		case listing.ReviewState.String == episodeReviewInReview:
			return nil, connect.NewError(connect.CodeFailedPrecondition, "the episode is already in review")
		case listing.ReviewState.String == episodeReviewApproved:
			return nil, connect.NewError(connect.CodeFailedPrecondition, "the episode is already approved")
		}
		return nil, s.openEpisodeReview(txCtx, tenant.ID, listing)
	}); err != nil {
		return nil, err
	}

	episode, err := s.consoleEpisode(ctx, tenant.ID, episodeID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.SubmitEpisodeForReviewResponse{Episode: episode}, nil
}

func (s *adminServer) ApproveEpisode(
	ctx context.Context,
	req *publiraadminv1.ApproveEpisodeRequest,
) (*publiraadminv1.ApproveEpisodeResponse, error) {
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	comment, err := episodeReviewComment(req.Comment, false)
	if err != nil {
		return nil, err
	}

	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		q := s.queriesFor(txCtx)
		listing, err := s.lockEpisodeListingForReview(txCtx, tenant.ID, episodeID)
		if err != nil {
			return nil, err
		}
		if listing.ReviewState.String != episodeReviewInReview {
			return nil, connect.NewError(connect.CodeFailedPrecondition, "the episode is not in review")
		}
		decider := sessionUserID(txCtx)
		round, err := q.DecideEpisodeReview(txCtx, dbmodels.DecideEpisodeReviewParams{
			Decision:        episodeReviewApproved,
			DecidedByUserID: decider,
			Comment:         comment,
			TenantID:        tenant.ID,
			EpisodeID:       episodeID,
		})
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeFailedPrecondition, "the episode is not in review")
		}
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to approve the episode review", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		if err := q.SetEpisodeListingReviewState(txCtx, dbmodels.SetEpisodeListingReviewStateParams{
			TenantID:         tenant.ID,
			EpisodeID:        episodeID,
			ReviewState:      sql.NullString{String: episodeReviewApproved, Valid: true},
			ReviewApprovedAt: round.DecidedAt,
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to record the approval on the episode", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		if err := s.writeEpisodeReviewAudit(txCtx, tenant.ID, "episode_review_approved", listing.EpisodePublicID); err != nil {
			return nil, err
		}
		if err := s.notifyEpisodeReviewSubmitter(txCtx, outbox.EventTypeEpisodeReviewApprovedNotification, tenant.ID, round, decider); err != nil {
			return nil, err
		}
		// An episode whose time passed while it waited is published now, the
		// way UpdateEpisodePublishSchedule publishes one given a time that has
		// passed, rather than on the scheduled publication job's next pass. One
		// with no body yet stays scheduled, for the job to publish once its
		// first page or its text is there.
		//
		// One left scheduled can be the series' next episode from now on, whose
		// time the series read answers.
		if listing.Status != "scheduled" || !listing.ScheduledAt.Valid || listing.ScheduledAt.Time.After(time.Now()) {
			return episodeRevalidateTags(tenant.ID.String()), nil
		}
		published, err := q.PublishEpisodeNowByIDForTenant(txCtx, dbmodels.PublishEpisodeNowByIDForTenantParams{TenantID: tenant.ID, ID: episodeID, ScheduledAt: listing.ScheduledAt.Time})
		if errors.Is(err, sql.ErrNoRows) {
			return episodeRevalidateTags(tenant.ID.String()), nil
		}
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to publish the approved episode", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		if !published {
			return episodeRevalidateTags(tenant.ID.String()), nil
		}
		if err := recordEpisodePublication(txCtx, q, tenant.ID, listing.SeriesID, episodeID); err != nil {
			return nil, s.internalDBError(ctx, "failed to record the publication of the approved episode", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		return publishepisodes.RevalidateTags(tenant.ID), nil
	}); err != nil {
		return nil, err
	}

	episode, err := s.consoleEpisode(ctx, tenant.ID, episodeID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.ApproveEpisodeResponse{Episode: episode}, nil
}

func (s *adminServer) ReturnEpisode(
	ctx context.Context,
	req *publiraadminv1.ReturnEpisodeRequest,
) (*publiraadminv1.ReturnEpisodeResponse, error) {
	if _, err := s.requireTenantAdmin(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	comment, err := episodeReviewComment(req.Comment, true)
	if err != nil {
		return nil, err
	}

	// The episode keeps its time and stays unpublished, so nothing a reader
	// sees changes.
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		q := s.queriesFor(txCtx)
		listing, err := s.lockEpisodeListingForReview(txCtx, tenant.ID, episodeID)
		if err != nil {
			return nil, err
		}
		if listing.ReviewState.String != episodeReviewInReview {
			return nil, connect.NewError(connect.CodeFailedPrecondition, "the episode is not in review")
		}
		decider := sessionUserID(txCtx)
		round, err := q.DecideEpisodeReview(txCtx, dbmodels.DecideEpisodeReviewParams{
			Decision:        episodeReviewReturned,
			DecidedByUserID: decider,
			Comment:         comment,
			TenantID:        tenant.ID,
			EpisodeID:       episodeID,
		})
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeFailedPrecondition, "the episode is not in review")
		}
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to return the episode review", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		if err := q.SetEpisodeListingReviewState(txCtx, dbmodels.SetEpisodeListingReviewStateParams{
			TenantID:    tenant.ID,
			EpisodeID:   episodeID,
			ReviewState: sql.NullString{String: episodeReviewReturned, Valid: true},
		}); err != nil {
			return nil, s.internalDBError(ctx, "failed to record the return on the episode", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
		}
		if err := s.writeEpisodeReviewAudit(txCtx, tenant.ID, "episode_review_returned", listing.EpisodePublicID); err != nil {
			return nil, err
		}
		return nil, s.notifyEpisodeReviewSubmitter(txCtx, outbox.EventTypeEpisodeReviewReturnedNotification, tenant.ID, round, decider)
	}); err != nil {
		return nil, err
	}

	episode, err := s.consoleEpisode(ctx, tenant.ID, episodeID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.ReturnEpisodeResponse{Episode: episode}, nil
}

func (s *adminServer) ListEpisodeReviews(
	ctx context.Context,
	req *publiraadminv1.ListEpisodeReviewsRequest,
) (*publiraadminv1.ListEpisodeReviewsResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	episodeID, err := parseRecordID(req.EpisodeId, "episode_id")
	if err != nil {
		return nil, err
	}
	q := s.queriesFor(ctx)
	if _, err := q.GetEpisodeByIDForTenant(ctx, dbmodels.GetEpisodeByIDForTenantParams{TenantID: tenant.ID, ID: episodeID}); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "episode not found")
		}
		return nil, s.internalDBError(ctx, "failed to get episode for its reviews", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	rows, err := q.ListEpisodeReviews(ctx, dbmodels.ListEpisodeReviewsParams{TenantID: tenant.ID, EpisodeID: episodeID, Limit: maxListedEpisodeReviews})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episode reviews", err, "tenant_id", tenant.ID.String(), "episode_id", episodeID.String())
	}
	rounds := make([]*publiraadminv1.EpisodeReviewRound, 0, len(rows))
	for _, row := range rows {
		state := publiratypesv1.EpisodeReviewState_EPISODE_REVIEW_STATE_IN_REVIEW
		if row.Decision.Valid {
			state, err = episodeReviewStateFromStored(row.Decision.String)
			if err != nil {
				return nil, s.internalError(ctx, "episode review holds a decision this build does not know", err, "tenant_id", tenant.ID.String(), "review_id", row.ID.String())
			}
		}
		rounds = append(rounds, &publiraadminv1.EpisodeReviewRound{
			Id:                      row.ID.String(),
			SubmittedAt:             apitime.Format(row.SubmittedAt),
			SubmittedByUserPublicId: row.SubmittedByPublicID,
			SubmittedByName:         row.SubmittedByName,
			State:                   state,
			DecidedAt:               formatOptionalTime(row.DecidedAt),
			DecidedByUserPublicId:   row.DecidedByPublicID,
			DecidedByName:           row.DecidedByName,
			Comment:                 row.Comment.String,
		})
	}
	return &publiraadminv1.ListEpisodeReviewsResponse{Rounds: rounds}, nil
}

// ListEpisodesInReview answers every episode of the tenant waiting for a review
// decision, soonest publication time first.
func (s *adminServer) ListEpisodesInReview(
	ctx context.Context,
	req *publiraadminv1.ListEpisodesInReviewRequest,
) (*publiraadminv1.ListEpisodesInReviewResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultEpisodesInReviewPageSize, maxEpisodesInReviewPageSize)
	cursor, keys, err := rpcerrors.DecodePageToken(req.Token, pagination.DecodeTimeUUID)
	if err != nil {
		return nil, err
	}
	rows, err := s.episodesInReviewPage(ctx, tenant.ID, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list episodes in review", err, "tenant_id", tenant.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	episodes := make([]*publiraadminv1.EpisodeInReview, 0, len(rows))
	for _, row := range rows {
		episodes = append(episodes, &publiraadminv1.EpisodeInReview{
			SeriesPublicId:          row.SeriesPublicID,
			SeriesTitle:             row.SeriesTitle,
			EpisodePublicId:         row.EpisodePublicID,
			EpisodeTitle:            row.EpisodeTitle,
			ScheduledAt:             apitime.Format(row.ScheduledAt),
			SubmittedAt:             apitime.Format(row.SubmittedAt),
			SubmittedByUserPublicId: row.SubmittedByPublicID,
			SubmittedByName:         row.SubmittedByName,
			RoundCount:              row.RoundCount,
			ReturnedRoundCount:      row.ReturnedRoundCount,
		})
	}

	res := &publiraadminv1.ListEpisodesInReviewResponse{Episodes: episodes}
	res.PreviousToken, res.NextToken = pagination.TimeUUIDTokens(pagination.ListKey{}, cursor, keys, rows, hasMore, func(row dbmodels.ListEpisodesInReviewForTenantAscRow) (time.Time, uuid.UUID) {
		return row.ScheduledAt, row.ID
	})
	return res, nil
}

// episodesInReviewPage reads one page in the direction the token points, in the
// shape of the ascending query's rows.
func (s *adminServer) episodesInReviewPage(
	ctx context.Context,
	tenantID uuid.UUID,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]dbmodels.ListEpisodesInReviewForTenantAscRow, error) {
	queries := s.queriesFor(ctx)
	params := dbmodels.ListEpisodesInReviewForTenantAscParams{
		TenantID:          tenantID,
		CursorID:          uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorInclusive:   keys.Inclusive,
		CursorScheduledAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		Limit:             limit,
	}
	if direction != pagination.Backward {
		return queries.ListEpisodesInReviewForTenantAsc(ctx, params)
	}
	rows, err := queries.ListEpisodesInReviewForTenantDesc(ctx, dbmodels.ListEpisodesInReviewForTenantDescParams(params))
	if err != nil {
		return nil, err
	}
	mapped := make([]dbmodels.ListEpisodesInReviewForTenantAscRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, dbmodels.ListEpisodesInReviewForTenantAscRow(row))
	}
	return mapped, nil
}
