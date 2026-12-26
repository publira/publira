package publicapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/pagination"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/push"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

const (
	defaultNotificationPageSize = int32(20)
	maxNotificationPageSize     = int32(100)
)

type notificationPageRow struct {
	id               uuid.UUID
	notificationType string
	payload          json.RawMessage
	isRead           bool
	readAt           sql.NullTime
	createdAt        time.Time
}

func notificationPayloadJSON(raw json.RawMessage) string {
	if len(raw) == 0 {
		return "{}"
	}
	return string(raw)
}

func mapNotificationDescRows(rows []dbmodels.ListNotificationsForUserDescRow) []notificationPageRow {
	mapped := make([]notificationPageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, notificationPageRow{
			id:               row.ID,
			notificationType: row.NotificationType,
			payload:          row.Payload,
			isRead:           row.IsRead,
			readAt:           row.ReadAt,
			createdAt:        row.CreatedAt,
		})
	}
	return mapped
}

func mapNotificationAscRows(rows []dbmodels.ListNotificationsForUserAscRow) []notificationPageRow {
	mapped := make([]notificationPageRow, 0, len(rows))
	for _, row := range rows {
		mapped = append(mapped, notificationPageRow{
			id:               row.ID,
			notificationType: row.NotificationType,
			payload:          row.Payload,
			isRead:           row.IsRead,
			readAt:           row.ReadAt,
			createdAt:        row.CreatedAt,
		})
	}
	return mapped
}

func (s *apiServer) notificationPage(
	ctx context.Context,
	tenantID, userID uuid.UUID,
	surface string,
	keys pagination.TimeUUIDKeys,
	direction pagination.Direction,
	limit int32,
) ([]notificationPageRow, error) {
	queries := s.queriesFor(ctx)
	if direction == pagination.Backward {
		rows, err := queries.ListNotificationsForUserAsc(ctx, dbmodels.ListNotificationsForUserAscParams{
			TenantID:        tenantID,
			UserID:          userID,
			Surface:         sql.NullString{String: surface, Valid: true},
			CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
			CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
			CursorInclusive: keys.Inclusive,
			Limit:           limit,
		})
		if err != nil {
			return nil, err
		}
		return mapNotificationAscRows(rows), nil
	}

	rows, err := queries.ListNotificationsForUserDesc(ctx, dbmodels.ListNotificationsForUserDescParams{
		TenantID:        tenantID,
		UserID:          userID,
		Surface:         sql.NullString{String: surface, Valid: true},
		CursorID:        uuid.NullUUID{UUID: keys.ID, Valid: keys.Valid},
		CursorCreatedAt: sql.NullTime{Time: keys.Time, Valid: keys.Valid},
		CursorInclusive: keys.Inclusive,
		Limit:           limit,
	})
	if err != nil {
		return nil, err
	}
	return mapNotificationDescRows(rows), nil
}

func notificationItemFromRow(row notificationPageRow) *publirav1.NotificationItem {
	readAt := ""
	if row.readAt.Valid {
		readAt = row.readAt.Time.UTC().Format(time.RFC3339)
	}
	return &publirav1.NotificationItem{
		Id:               row.id.String(),
		NotificationType: row.notificationType,
		Payload:          notificationPayloadJSON(row.payload),
		IsRead:           row.isRead,
		ReadAt:           readAt,
		CreatedAt:        row.createdAt.UTC().Format(time.RFC3339),
	}
}

func (s *apiServer) ListNotifications(
	ctx context.Context,
	req *publirav1.ListNotificationsRequest,
) (*publirav1.ListNotificationsResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "reader state"); err != nil {
		return nil, err
	}

	limit := pagination.NormalizeLimit(req.Limit, defaultNotificationPageSize, maxNotificationPageSize)
	cursor, err := decodeSurfaceToken(req.Token, surface)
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

	rows, err := s.notificationPage(ctx, tenant.ID, user.ID, surface, keys, cursor.Direction, limit+1)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to list notifications", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	rows, hasMore := pagination.Page(rows, limit, cursor.Direction)

	items := make([]*publirav1.NotificationItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, notificationItemFromRow(row))
	}

	res := &publirav1.ListNotificationsResponse{Notifications: items}
	switch {
	case len(rows) > 0:
		hasPrevious, hasNext := pagination.Neighbors(cursor, hasMore)
		if hasPrevious {
			res.PreviousToken = pagination.EncodeTimeUUID(pagination.Backward, rows[0].createdAt, rows[0].id)
		}
		if hasNext {
			last := rows[len(rows)-1]
			res.NextToken = pagination.EncodeTimeUUID(pagination.Forward, last.createdAt, last.id)
		}
	case cursor.Direction == pagination.Forward && !keys.Inclusive:
		res.PreviousToken = pagination.EncodeTimeUUIDRecovery(pagination.Backward, keys.Time, keys.ID)
	case cursor.Direction == pagination.Backward && !keys.Inclusive:
		res.NextToken = pagination.EncodeTimeUUIDRecovery(pagination.Forward, keys.Time, keys.ID)
	}
	bindSurfaceTokens(surface, &res.PreviousToken, &res.NextToken)

	return res, nil
}

func (s *apiServer) CountUnreadNotifications(
	ctx context.Context,
	req *publirav1.CountUnreadNotificationsRequest,
) (*publirav1.CountUnreadNotificationsResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "reader state"); err != nil {
		return nil, err
	}

	unread, err := s.queriesFor(ctx).CountUnreadNotificationsForUser(ctx, dbmodels.CountUnreadNotificationsForUserParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
		Surface:  sql.NullString{String: surface, Valid: true},
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to count unread notifications", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	return &publirav1.CountUnreadNotificationsResponse{UnreadCount: unread}, nil
}

func (s *apiServer) MarkNotificationAsRead(
	ctx context.Context,
	req *publirav1.MarkNotificationAsReadRequest,
) (*publirav1.MarkNotificationAsReadResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionMarkAsRead, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "reader state"); err != nil {
		return nil, err
	}

	notificationID, parseErr := uuid.Parse(strings.TrimSpace(req.NotificationId))
	if parseErr != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, "notification_id is invalid")
	}

	_, err = s.queriesFor(ctx).MarkNotificationAsRead(ctx, dbmodels.MarkNotificationAsReadParams{
		ID:       notificationID,
		TenantID: tenant.ID,
		UserID:   user.ID,
	})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, connect.NewError(connect.CodeNotFound, "notification not found")
		}
		return nil, s.internalDBError(ctx, "failed to mark notification as read", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String(), "notification_id", notificationID.String())
	}

	return &publirav1.MarkNotificationAsReadResponse{Marked: true}, nil
}

func (s *apiServer) MarkAllNotificationsAsRead(
	ctx context.Context,
	req *publirav1.MarkAllNotificationsAsReadRequest,
) (*publirav1.MarkAllNotificationsAsReadResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargePlatformReaderAction(ctx, actionMarkAsRead, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	surface, err := callingSurface(req.Surface)
	if err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "reader state"); err != nil {
		return nil, err
	}

	marked, err := s.queriesFor(ctx).MarkAllNotificationsAsRead(ctx, dbmodels.MarkAllNotificationsAsReadParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
		Surface:  sql.NullString{String: surface, Valid: true},
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to mark all notifications as read", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	markedCount, err := notificationMarkedCount(marked)
	if err != nil {
		return nil, err
	}

	return &publirav1.MarkAllNotificationsAsReadResponse{MarkedCount: markedCount}, nil
}

func (s *apiServer) RegisterPushDevice(
	ctx context.Context,
	req *publirav1.RegisterPushDeviceRequest,
) (*publirav1.RegisterPushDeviceResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}
	if err := s.chargeReaderAction(ctx, actionPushDevice, tenant.ID, user.ID); err != nil {
		return nil, err
	}

	platform, err := pushDevicePlatform(req.Platform)
	if err != nil {
		return nil, err
	}
	registration, err := s.pushDeviceRegistration(ctx, req, platform)
	if err != nil {
		return nil, err
	}

	tx, err := s.beginTenantTx(ctx)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to begin push device registration transaction", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	defer tx.Rollback() //nolint:errcheck
	txq := dbmodels.New(tx)
	// Locked so that two registrations at once each trim against the other's
	// row rather than both keeping the cap's worth they saw before either
	// wrote.
	if _, err := txq.GetUserByIDForUpdate(ctx, dbmodels.GetUserByIDForUpdateParams{TenantID: tenant.ID, ID: user.ID}); errors.Is(err, sql.ErrNoRows) {
		return nil, invalidSessionError()
	} else if err != nil {
		return nil, s.internalDBError(ctx, "failed to lock the account for a push device registration", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	// The token is the primary key, so this moves a token another reader left
	// on the same phone to whoever is signed in now rather than adding a
	// second row that would push their episodes to this reader.
	_, err = txq.UpsertUserPushDevice(ctx, dbmodels.UpsertUserPushDeviceParams{
		TenantID:  tenant.ID,
		UserID:    user.ID,
		Token:     registration.token,
		Platform:  platform,
		TokenType: registration.tokenType,
		Endpoint:  registration.endpoint,
		P256dh:    registration.p256dh,
		Auth:      registration.auth,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to register push device", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	// Replacing the oldest rather than refusing, because a reader never sees
	// the registrations they hold: a phone replaced or a browser reset leaves
	// its row behind until a send finds it dead, and refusing would leave the
	// device in their hand with no notifications and nothing to remove.
	if _, err := txq.DeleteUserPushDevicesBeyondNewest(ctx, dbmodels.DeleteUserPushDevicesBeyondNewestParams{
		TenantID:   tenant.ID,
		UserID:     user.ID,
		KeptToken:  registration.token,
		KeepOthers: maxPushDevicesPerAccount - 1,
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to remove the oldest push devices", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	if err := tx.Commit(); err != nil {
		return nil, s.internalDBError(ctx, "failed to commit push device registration", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}

	return &publirav1.RegisterPushDeviceResponse{Registered: true}, nil
}

func (s *apiServer) UnregisterPushDevice(
	ctx context.Context,
	req *publirav1.UnregisterPushDeviceRequest,
) (*publirav1.UnregisterPushDeviceResponse, error) {
	tenant, user, _, err := s.currentUserFromSession(ctx, req.Tenant, rpcmiddleware.RequestHeader(ctx))
	if err != nil {
		return nil, err
	}

	if err := s.chargeReaderAction(ctx, actionPushDevice, tenant.ID, user.ID); err != nil {
		return nil, err
	}

	token, err := pushDeviceToken(firstNonEmpty(req.Endpoint, req.Token))
	if err != nil {
		return nil, err
	}

	// Scoped to the caller, so a token registered to another reader is left
	// where it is. Removing nothing is not a failure: signing out has to
	// succeed whether or not the row outlived the session.
	removed, err := s.queriesFor(ctx).DeleteUserPushDeviceForUser(ctx, dbmodels.DeleteUserPushDeviceForUserParams{
		TenantID: tenant.ID,
		UserID:   user.ID,
		Token:    token,
	})
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to unregister push device", err, "tenant_id", tenant.ID.String(), "user_id", user.ID.String())
	}
	return &publirav1.UnregisterPushDeviceResponse{Unregistered: removed > 0}, nil
}

// maxPushDevicesPerAccount bounds the push devices one reader may hold. A
// person signs in on a phone, a tablet and a browser or two; the bound is
// there for a script registering destinations one after another, every one of
// which the worker sends each of the reader's notifications to.
const maxPushDevicesPerAccount = 20

// maxPushDeviceTokenBytes bounds what one device can store. An FCM
// registration token is a few hundred bytes and a Firebase Installation ID far
// fewer, so this leaves room for a longer one, and it stays under the roughly
// 2704 bytes a btree index entry can hold: the token is the table's primary
// key, and a value the index refuses would reach the reader as an internal
// error rather than as the invalid argument it is.
// `user_push_devices_token_byte_limit_check` holds the same bound in the
// schema.
const maxPushDeviceTokenBytes = 1024

func pushDeviceToken(raw string) (string, error) {
	token := strings.TrimSpace(raw)
	if token == "" {
		return "", connect.NewError(connect.CodeInvalidArgument, "token is required")
	}
	if len(token) > maxPushDeviceTokenBytes {
		return "", connect.NewError(connect.CodeInvalidArgument, "token is too long")
	}
	return token, nil
}

func pushDevicePlatform(platform publirav1.PushPlatform) (string, error) {
	switch platform {
	case publirav1.PushPlatform_PUSH_PLATFORM_ANDROID:
		return "android", nil
	case publirav1.PushPlatform_PUSH_PLATFORM_IOS:
		return "ios", nil
	case publirav1.PushPlatform_PUSH_PLATFORM_WEB:
		return "web", nil
	case publirav1.PushPlatform_PUSH_PLATFORM_UNSPECIFIED:
		return "", connect.NewError(connect.CodeInvalidArgument, "platform is required")
	default:
		return "", connect.NewError(connect.CodeInvalidArgument, "platform is invalid")
	}
}

type pushDeviceRegistration struct {
	token     string
	tokenType string
	endpoint  sql.NullString
	p256dh    sql.NullString
	auth      sql.NullString
}

func (s *apiServer) pushDeviceRegistration(ctx context.Context, request *publirav1.RegisterPushDeviceRequest, platform string) (pushDeviceRegistration, error) {
	if platform != "web" {
		if strings.TrimSpace(request.Endpoint) != "" || strings.TrimSpace(request.P256Dh) != "" || strings.TrimSpace(request.Auth) != "" {
			return pushDeviceRegistration{}, connect.NewError(connect.CodeInvalidArgument, "web push subscription fields require platform web")
		}
		token, err := pushDeviceToken(request.Token)
		if err != nil {
			return pushDeviceRegistration{}, err
		}
		tokenType, err := pushDeviceTokenType(request.TokenType)
		if err != nil {
			return pushDeviceRegistration{}, err
		}
		return pushDeviceRegistration{token: token, tokenType: tokenType}, nil
	}
	if request.TokenType != publirav1.PushTokenType_PUSH_TOKEN_TYPE_UNSPECIFIED {
		return pushDeviceRegistration{}, connect.NewError(connect.CodeInvalidArgument, "token_type requires platform android or ios")
	}
	publicKey, err := s.webPushKeys.PublicKey(ctx)
	if err != nil {
		return pushDeviceRegistration{}, s.internalDBError(ctx, "failed to read the web push public key", err)
	}
	if publicKey == "" {
		return pushDeviceRegistration{}, connect.NewError(connect.CodeFailedPrecondition, "web push is not configured")
	}
	endpoint, err := pushDeviceToken(request.Endpoint)
	if err != nil {
		return pushDeviceRegistration{}, connect.NewError(connect.CodeInvalidArgument, "endpoint is required")
	}
	endpoint, err = push.ValidateWebPushEndpoint(endpoint)
	if err != nil {
		return pushDeviceRegistration{}, connect.NewError(connect.CodeInvalidArgument, "endpoint must be an HTTPS URL")
	}
	p256dh, err := pushDeviceToken(request.P256Dh)
	if err != nil {
		return pushDeviceRegistration{}, connect.NewError(connect.CodeInvalidArgument, "p256dh is required")
	}
	auth, err := pushDeviceToken(request.Auth)
	if err != nil {
		return pushDeviceRegistration{}, connect.NewError(connect.CodeInvalidArgument, "auth is required")
	}
	return pushDeviceRegistration{
		token:     endpoint,
		tokenType: "registration_token",
		endpoint:  sql.NullString{String: endpoint, Valid: true},
		p256dh:    sql.NullString{String: p256dh, Valid: true},
		auth:      sql.NullString{String: auth, Valid: true},
	}, nil
}

// pushDeviceTokenType is the user_push_devices.token_type an FCM registration
// is stored with. Unspecified is a registration token, which is what every app
// release that predates the field registers.
func pushDeviceTokenType(tokenType publirav1.PushTokenType) (string, error) {
	switch tokenType {
	case publirav1.PushTokenType_PUSH_TOKEN_TYPE_UNSPECIFIED, publirav1.PushTokenType_PUSH_TOKEN_TYPE_REGISTRATION_TOKEN:
		return "registration_token", nil
	case publirav1.PushTokenType_PUSH_TOKEN_TYPE_INSTALLATION_ID:
		return "installation_id", nil
	default:
		return "", connect.NewError(connect.CodeInvalidArgument, "token_type is invalid")
	}
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

func notificationMarkedCount(marked int64) (int32, error) {
	if marked < 0 || marked > math.MaxInt32 {
		return 0, connect.NewError(connect.CodeInternal, "internal server error")
	}
	return int32(marked), nil
}

// notificationEmailCategories maps the category an unsubscribe token names to
// the email cell it turns off, and to the name the response gives that cell.
var notificationEmailCategories = map[outbox.NotificationCategory]publirav1.NotificationEmailCategory{
	outbox.NotificationCategoryFollowedEpisodes: publirav1.NotificationEmailCategory_NOTIFICATION_EMAIL_CATEGORY_FOLLOWED_EPISODES,
	outbox.NotificationCategoryFollowedCreators: publirav1.NotificationEmailCategory_NOTIFICATION_EMAIL_CATEGORY_FOLLOWED_CREATORS,
	outbox.NotificationCategoryComments:         publirav1.NotificationEmailCategory_NOTIFICATION_EMAIL_CATEGORY_COMMENTS,
	outbox.NotificationCategoryAnnouncements:    publirav1.NotificationEmailCategory_NOTIFICATION_EMAIL_CATEGORY_ANNOUNCEMENTS,
}

// unsubscribeEmailCells is the update that turns category's email cell off and
// leaves every other cell as it is stored.
func unsubscribeEmailCells(category publirav1.NotificationEmailCategory) notificationEmailCells {
	off := sql.NullBool{Bool: false, Valid: true}
	var cells notificationEmailCells
	switch category {
	case publirav1.NotificationEmailCategory_NOTIFICATION_EMAIL_CATEGORY_FOLLOWED_EPISODES:
		cells.followedEpisodes = off
	case publirav1.NotificationEmailCategory_NOTIFICATION_EMAIL_CATEGORY_FOLLOWED_CREATORS:
		cells.followedCreators = off
	case publirav1.NotificationEmailCategory_NOTIFICATION_EMAIL_CATEGORY_COMMENTS:
		cells.comments = off
	case publirav1.NotificationEmailCategory_NOTIFICATION_EMAIL_CATEGORY_ANNOUNCEMENTS:
		cells.announcements = off
	}
	return cells
}

// UnsubscribeNotificationEmail turns off the email cell a notification mail's
// unsubscribe token names, for the reader it names, without a session. The
// token is the whole of the credential, so it is verified, and held to the
// tenant the request was made on, before anything is read about the reader.
// The update writes the one cell and nothing else, so a token presented again
// writes the same off and cannot turn anything on.
func (s *apiServer) UnsubscribeNotificationEmail(
	ctx context.Context,
	req *publirav1.UnsubscribeNotificationEmailRequest,
) (*publirav1.UnsubscribeNotificationEmailResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	invalidToken := connect.NewError(connect.CodeUnauthenticated, "the unsubscribe token is not valid")
	if s.tokens == nil {
		return nil, invalidToken
	}
	claims, err := s.tokens.VerifyEmailUnsubscribeToken(req.GetToken())
	if err != nil || claims.TenantID != tenant.ID.String() {
		return nil, invalidToken
	}
	category, ok := notificationEmailCategories[outbox.NotificationCategory(claims.EmailCategory)]
	if !ok {
		return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Sprintf("the unsubscribe token names category %q, which has no email cell", claims.EmailCategory))
	}
	user, err := s.queriesFor(ctx).GetUserByPublicIDForTenant(ctx, dbmodels.GetUserByPublicIDForTenantParams{
		PublicID: claims.Subject,
		TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil, connect.NewError(connect.CodeNotFound, "reader not found")
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get user by public id", err, "tenant_id", tenant.ID.String(), "public_id", claims.Subject)
	}
	if err := s.chargeReaderAction(ctx, actionUpdateNotificationSettings, tenant.ID, user.ID); err != nil {
		return nil, err
	}
	if err := s.scopeReaderUser(ctx, user.ID, "reader state"); err != nil {
		return nil, err
	}
	cells := unsubscribeEmailCells(category)
	if _, err := s.queriesFor(ctx).UpsertUserNotificationSettings(ctx, dbmodels.UpsertUserNotificationSettingsParams{
		TenantID:                     tenant.ID,
		UserID:                       user.ID,
		FollowedEpisodesEmailEnabled: cells.followedEpisodes,
		FollowedCreatorsEmailEnabled: cells.followedCreators,
		CommentsEmailEnabled:         cells.comments,
		AnnouncementsEmailEnabled:    cells.announcements,
	}); err != nil {
		return nil, s.internalDBError(ctx, "failed to unsubscribe from notification email", err, "user_id", user.ID.String())
	}
	return &publirav1.UnsubscribeNotificationEmailResponse{Category: category}, nil
}
