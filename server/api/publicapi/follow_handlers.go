package publicapi

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/pagination"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

const (
	defaultFollowPageSize = int32(20)
	maxFollowPageSize     = int32(100)

	followTargetEpisode = "episode"
	followTargetCreator = "creator"
	followTargetSeries  = "series"
)

type resolvedFollowTarget struct {
	typeName string
	id       uuid.UUID
}

// resolveFollowTarget always starts from the public catalog query. This gives
// all follow RPCs the same not-found behaviour for foreign, unpublished, and
// missing targets, and for targets the calling surface may not show, before
// they read or change a member-specific relation.
func (s *apiServer) resolveFollowTarget(
	ctx context.Context,
	tenantID uuid.UUID,
	surface string,
	target *publirav1.FollowTarget,
) (resolvedFollowTarget, error) {
	if target == nil || strings.TrimSpace(target.Id) == "" {
		return resolvedFollowTarget{}, connect.NewError(connect.CodeInvalidArgument, "target is required")
	}
	targetID, err := requestRecordID("target.id", target.Id)
	if err != nil {
		return resolvedFollowTarget{}, err
	}

	queries := s.queriesFor(ctx)
	switch target.Type {
	case publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_EPISODE:
		row, err := queries.GetPublishedEpisodeForTenant(ctx, dbmodels.GetPublishedEpisodeForTenantParams{
			TenantID: tenantID,
			Surface:  surface,
			ID:       recordIDKey(targetID),
		})
		if err == nil {
			return resolvedFollowTarget{typeName: followTargetEpisode, id: row.ID}, nil
		}
		if errors.Is(err, sql.ErrNoRows) {
			return resolvedFollowTarget{}, connect.NewError(connect.CodeNotFound, "target not found")
		}
		return resolvedFollowTarget{}, s.internalDBError(ctx, "failed to get follow episode target", err, "tenant_id", tenantID.String())
	case publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_CREATOR:
		row, err := queries.GetPublishedCreatorForTenant(ctx, dbmodels.GetPublishedCreatorForTenantParams{
			TenantID: tenantID,
			Surface:  surface,
			ID:       recordIDKey(targetID),
		})
		if err == nil {
			return resolvedFollowTarget{typeName: followTargetCreator, id: row.ID}, nil
		}
		if errors.Is(err, sql.ErrNoRows) {
			return resolvedFollowTarget{}, connect.NewError(connect.CodeNotFound, "target not found")
		}
		return resolvedFollowTarget{}, s.internalDBError(ctx, "failed to get follow creator target", err, "tenant_id", tenantID.String())
	case publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_SERIES:
		row, err := queries.GetPublishedSeriesID(ctx, dbmodels.GetPublishedSeriesIDParams{
			TenantID: tenantID,
			Surface:  surface,
			ID:       targetID,
		})
		if err == nil {
			return resolvedFollowTarget{typeName: followTargetSeries, id: row}, nil
		}
		if errors.Is(err, sql.ErrNoRows) {
			return resolvedFollowTarget{}, connect.NewError(connect.CodeNotFound, "target not found")
		}
		return resolvedFollowTarget{}, s.internalDBError(ctx, "failed to get follow series target", err, "tenant_id", tenantID.String())
	default:
		return resolvedFollowTarget{}, connect.NewError(connect.CodeInvalidArgument, "target type is invalid")
	}
}

func (s *apiServer) followStatus(
	ctx context.Context,
	tenantID, userID uuid.UUID,
	surface string,
	target resolvedFollowTarget,
) (bool, error) {
	queries := s.queriesFor(ctx)
	switch target.typeName {
	case followTargetEpisode:
		return queries.UserFollowsPublishedEpisode(ctx, dbmodels.UserFollowsPublishedEpisodeParams{
			TenantID:  tenantID,
			UserID:    userID,
			Surface:   surface,
			EpisodeID: target.id,
		})
	case followTargetCreator:
		return queries.UserFollowsPublishedCreator(ctx, dbmodels.UserFollowsPublishedCreatorParams{
			TenantID:  tenantID,
			UserID:    userID,
			Surface:   surface,
			CreatorID: target.id,
		})
	case followTargetSeries:
		return queries.UserFollowsPublishedSeries(ctx, dbmodels.UserFollowsPublishedSeriesParams{
			TenantID: tenantID,
			UserID:   userID,
			Surface:  surface,
			SeriesID: target.id,
		})
	default:
		return false, errors.New("unknown follow target type")
	}
}

func (s *apiServer) GetMyFollowStatus(
	ctx context.Context,
	req *publirav1.GetMyFollowStatusRequest,
) (*publirav1.GetMyFollowStatusResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "follow"); err != nil {
		return nil, err
	}
	target, err := s.resolveFollowTarget(ctx, tenant.ID, surface, req.Target)
	if err != nil {
		return nil, err
	}
	following, err := s.followStatus(ctx, tenant.ID, user.ID, surface, target)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get follow status", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	return noStorePrivateResponse(ctx, &publirav1.GetMyFollowStatusResponse{IsFollowing: following}), nil
}

func (s *apiServer) Follow(
	ctx context.Context,
	req *publirav1.FollowRequest,
) (*publirav1.FollowResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionFollow, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "follow"); err != nil {
		return nil, err
	}
	target, err := s.resolveFollowTarget(ctx, tenant.ID, surface, req.Target)
	if err != nil {
		return nil, err
	}

	queries := s.queriesFor(ctx)
	switch target.typeName {
	case followTargetEpisode:
		_, err = queries.CreateEpisodeFollow(ctx, dbmodels.CreateEpisodeFollowParams{TenantID: tenant.ID, UserID: user.ID, EpisodeID: target.id})
	case followTargetCreator:
		_, err = queries.CreateCreatorFollow(ctx, dbmodels.CreateCreatorFollowParams{TenantID: tenant.ID, UserID: user.ID, CreatorID: target.id})
	case followTargetSeries:
		_, err = queries.CreateSeriesFollow(ctx, dbmodels.CreateSeriesFollowParams{TenantID: tenant.ID, UserID: user.ID, SeriesID: target.id})
	}
	// INSERT .. ON CONFLICT DO NOTHING RETURNING produces sql.ErrNoRows for an
	// already-followed target. Treat that as the same successful final state.
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, s.internalDBError(ctx, "failed to follow target", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	return noStorePrivateResponse(ctx, &publirav1.FollowResponse{IsFollowing: true}), nil
}

func (s *apiServer) Unfollow(
	ctx context.Context,
	req *publirav1.UnfollowRequest,
) (*publirav1.UnfollowResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionFollow, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "follow"); err != nil {
		return nil, err
	}
	target, err := s.resolveFollowTarget(ctx, tenant.ID, surface, req.Target)
	if err != nil {
		return nil, err
	}

	queries := s.queriesFor(ctx)
	switch target.typeName {
	case followTargetEpisode:
		_, err = queries.DeleteEpisodeFollow(ctx, dbmodels.DeleteEpisodeFollowParams{TenantID: tenant.ID, UserID: user.ID, EpisodeID: target.id})
	case followTargetCreator:
		_, err = queries.DeleteCreatorFollow(ctx, dbmodels.DeleteCreatorFollowParams{TenantID: tenant.ID, UserID: user.ID, CreatorID: target.id})
	case followTargetSeries:
		_, err = queries.DeleteSeriesFollow(ctx, dbmodels.DeleteSeriesFollowParams{TenantID: tenant.ID, UserID: user.ID, SeriesID: target.id})
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to unfollow target", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	return noStorePrivateResponse(ctx, &publirav1.UnfollowResponse{IsFollowing: false}), nil
}

type followCursorKeys struct {
	createdAt  sql.NullTime
	targetType sql.NullString
	targetID   uuid.NullUUID
	inclusive  bool
}

func decodeFollowCursorKeys(cursor pagination.Cursor) (followCursorKeys, error) {
	reader := cursor.Reader()
	createdAt := reader.Time()
	targetType := reader.Text()
	targetID := reader.UUID()
	inclusive, err := reader.EndInclusive()
	if err != nil {
		return followCursorKeys{}, err
	}
	if _, ok := followTargetTypeFromRow(targetType); !ok {
		return followCursorKeys{}, pagination.ErrInvalidToken
	}
	return followCursorKeys{
		createdAt:  sql.NullTime{Time: createdAt, Valid: true},
		targetType: sql.NullString{String: targetType, Valid: true},
		targetID:   uuid.NullUUID{UUID: targetID, Valid: true},
		inclusive:  inclusive,
	}, nil
}

// publishedFollowTarget is what a followed target is called in public: its
// public ID, its title or name, and the locale a title is written in, empty for
// an Author.
type publishedFollowTarget struct {
	publicID   string
	name       string
	nameLocale string
}

type followTargetKey struct {
	typeName string
	id       uuid.UUID
}

// publishedFollowTargets resolves public identifiers and names only at the API
// boundary, with one query per target type. Follow rows and cursor keys retain
// just their internal UUID target IDs.
func (s *apiServer) publishedFollowTargets(
	ctx context.Context,
	tenantID uuid.UUID,
	surface, readerLocale string,
	follows []dbmodels.ListUserFollowsByCreatedAtDescRow,
) (map[followTargetKey]publishedFollowTarget, error) {
	targets := make(map[followTargetKey]publishedFollowTarget, len(follows))
	idsByType := make(map[string][]uuid.UUID)
	for _, follow := range follows {
		idsByType[follow.TargetType] = append(idsByType[follow.TargetType], follow.TargetID)
	}

	queries := s.queriesFor(ctx)
	if ids := idsByType[followTargetEpisode]; len(ids) > 0 {
		rows, err := queries.ListPublishedEpisodeFollowTargetsByIDs(ctx, dbmodels.ListPublishedEpisodeFollowTargetsByIDsParams{
			TenantID: tenantID,
			Surface:  surface,
			Locale:   readerLocale,
			Ids:      ids,
		})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			targets[followTargetKey{followTargetEpisode, row.ID}] = publishedFollowTarget{publicID: row.PublicID, name: row.Title, nameLocale: row.TitleLocale}
		}
	}
	if ids := idsByType[followTargetCreator]; len(ids) > 0 {
		rows, err := queries.ListPublishedCreatorFollowTargetsByIDs(ctx, dbmodels.ListPublishedCreatorFollowTargetsByIDsParams{
			TenantID: tenantID,
			Surface:  surface,
			Ids:      ids,
		})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			targets[followTargetKey{followTargetCreator, row.ID}] = publishedFollowTarget{publicID: row.PublicID, name: row.Name}
		}
	}
	if ids := idsByType[followTargetSeries]; len(ids) > 0 {
		rows, err := queries.ListPublishedSeriesFollowTargetsByIDs(ctx, dbmodels.ListPublishedSeriesFollowTargetsByIDsParams{
			TenantID: tenantID,
			Surface:  surface,
			Locale:   readerLocale,
			Ids:      ids,
		})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			targets[followTargetKey{followTargetSeries, row.ID}] = publishedFollowTarget{publicID: row.PublicID, name: row.Title, nameLocale: row.TitleLocale}
		}
	}
	return targets, nil
}

func (s *apiServer) followPage(
	ctx context.Context,
	tenantID, userID uuid.UUID,
	surface string,
	keys followCursorKeys,
	direction pagination.Direction,
	limit int32,
) ([]dbmodels.ListUserFollowsByCreatedAtDescRow, error) {
	queries := s.queriesFor(ctx)
	params := dbmodels.ListUserFollowsByCreatedAtDescParams{
		TenantID:         tenantID,
		UserID:           userID,
		Surface:          surface,
		CursorCreatedAt:  keys.createdAt,
		CursorInclusive:  keys.inclusive,
		CursorTargetType: keys.targetType,
		CursorTargetID:   keys.targetID,
		Limit:            limit,
	}
	if direction == pagination.Backward {
		ascending, err := queries.ListUserFollowsByCreatedAtAsc(ctx, dbmodels.ListUserFollowsByCreatedAtAscParams(params))
		if err != nil {
			return nil, err
		}
		rows := make([]dbmodels.ListUserFollowsByCreatedAtDescRow, 0, len(ascending))
		for _, row := range ascending {
			rows = append(rows, dbmodels.ListUserFollowsByCreatedAtDescRow(row))
		}
		return rows, nil
	}

	return queries.ListUserFollowsByCreatedAtDesc(ctx, params)
}

func followTargetTypeFromRow(typeName string) (publirav1.FollowTargetType, bool) {
	switch typeName {
	case followTargetEpisode:
		return publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_EPISODE, true
	case followTargetCreator:
		return publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_CREATOR, true
	case followTargetSeries:
		return publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_SERIES, true
	default:
		return publirav1.FollowTargetType_FOLLOW_TARGET_TYPE_UNSPECIFIED, false
	}
}

func encodeFollowCursor(direction pagination.Direction, row dbmodels.ListUserFollowsByCreatedAtDescRow) string {
	return pagination.Encode(direction, row.CreatedAt.UTC().Format(time.RFC3339Nano), row.TargetType, row.TargetID.String())
}

func encodeFollowRecoveryToken(direction pagination.Direction, keys followCursorKeys) string {
	return pagination.Encode(direction, keys.createdAt.Time.UTC().Format(time.RFC3339Nano), keys.targetType.String, keys.targetID.UUID.String(), pagination.InclusiveKey)
}

func (s *apiServer) ListMyFollows(
	ctx context.Context,
	req *publirav1.ListMyFollowsRequest,
) (*publirav1.ListMyFollowsResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	readerLocale, err := readerLocaleOf(req.Locale, tenant)
	if err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "follow"); err != nil {
		return nil, err
	}
	limit := pagination.NormalizeLimit(req.Limit, defaultFollowPageSize, maxFollowPageSize)
	cursor, keys, err := decodeSurfacePageToken(req.Token, surface, decodeFollowCursorKeys)
	if err != nil {
		return nil, err
	}

	rows, err := s.followPage(ctx, tenant.ID, user.ID, surface, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list follows", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)
	targets, err := s.publishedFollowTargets(ctx, tenant.ID, surface, readerLocale, rows)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to resolve public follow targets", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	items := make([]*publirav1.MyFollow, 0, len(rows))
	for _, row := range rows {
		targetType, ok := followTargetTypeFromRow(row.TargetType)
		if !ok {
			return nil, s.internalDBError(ctx, "invalid follow target type from database", errors.New("unknown follow target type"), "tenant_id", tenant.ID.String())
		}
		target, ok := targets[followTargetKey{row.TargetType, row.TargetID}]
		// A target can lose publication between the cursor query and this public
		// projection. Omit it rather than reveal its identifier.
		if !ok {
			continue
		}
		items = append(items, &publirav1.MyFollow{
			TargetType:       targetType,
			TargetId:         row.TargetID.String(),
			TargetPublicId:   target.publicID,
			TargetName:       target.name,
			TargetNameLocale: target.nameLocale,
			FollowedAt:       apitime.Format(row.CreatedAt),
		})
	}

	res := &publirav1.ListMyFollowsResponse{Follows: items}
	res.PreviousToken, res.NextToken = pagination.Tokens(cursor, rows, hasMore, encodeFollowCursor,
		pagination.RecoverOnce(keys.inclusive, func(direction pagination.Direction) string {
			return encodeFollowRecoveryToken(direction, keys)
		}),
	)
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)
	return noStorePrivateResponse(ctx, res), nil
}
