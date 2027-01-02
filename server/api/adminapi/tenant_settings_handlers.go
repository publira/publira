package adminapi

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/catalogindex"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/platformconfig"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenanttz"
)

// tenantTimezoneRevalidateTags lists the public site caches that render tenant
// wall-clock date/time, so a time zone change is reflected right away.
func tenantTimezoneRevalidateTags(tenantID string) []string {
	normalizedTenantID := strings.TrimSpace(tenantID)
	return []string{
		fmt.Sprintf("tenant:%s:site", normalizedTenantID),
		fmt.Sprintf("tenant:%s:series:list", normalizedTenantID),
		fmt.Sprintf("tenant:%s:series:detail", normalizedTenantID),
		fmt.Sprintf("tenant:%s:pages", normalizedTenantID),
	}
}

func (s *adminServer) GetTenantTimezone(
	ctx context.Context,
	req *publiraadminv1.GetTenantTimezoneRequest,
) (*publiraadminv1.GetTenantTimezoneResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	return &publiraadminv1.GetTenantTimezoneResponse{
		Timezone: tenanttz.Resolve(tenant.Timezone, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx))),
	}, nil
}

func (s *adminServer) UpdateTenantTimezone(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantTimezoneRequest,
) (*publiraadminv1.UpdateTenantTimezoneResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	timezone, err := tenanttz.Normalize(req.Timezone)
	if err != nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, err, "timezone")
	}

	var updated dbmodels.Tenant
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		row, err := s.queriesFor(txCtx).UpdateTenantTimezone(txCtx, dbmodels.UpdateTenantTimezoneParams{
			ID:       tenant.ID,
			Timezone: timezone,
		})
		if errors.Is(err, sql.ErrNoRows) {
			updated, err = s.unchangedTenant(txCtx, tenant.ID)
			return nil, err
		}
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to update tenant timezone", err, "tenant_id", tenant.ID.String())
		}
		updated = row
		if err := s.writeTenantSettingAudit(txCtx, tenant, session, "tenant_timezone_updated", "tenant_timezone"); err != nil {
			return nil, err
		}
		return tenantTimezoneRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	return &publiraadminv1.UpdateTenantTimezoneResponse{
		Timezone: tenanttz.Resolve(updated.Timezone, platformconfig.DefaultTimeZoneFunc(ctx, s.queriesFor(ctx))),
	}, nil
}

// unchangedTenant reads the tenant row back inside the transaction txCtx
// carries, after an update that matched no row because the tenant already held
// the value: the answer is still the stored row, as it is after a write.
func (s *adminServer) unchangedTenant(txCtx context.Context, tenantID uuid.UUID) (dbmodels.Tenant, error) {
	row, err := s.queriesFor(txCtx).GetTenantByID(txCtx, tenantID)
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.Tenant{}, connect.NewError(connect.CodeNotFound, "tenant not found")
	}
	if err != nil {
		return dbmodels.Tenant{}, s.internalDBError(txCtx, "failed to get tenant", err, "tenant_id", tenantID.String())
	}
	return row, nil
}

// tenantDefaultLocaleRevalidateTags lists the public site caches that render
// tenant-facing copy, so a change to the default locale or to the locales the
// site offers is reflected right away.
func tenantDefaultLocaleRevalidateTags(tenantID string) []string {
	return tenantTimezoneRevalidateTags(tenantID)
}

func (s *adminServer) GetTenantDefaultLocale(
	ctx context.Context,
	req *publiraadminv1.GetTenantDefaultLocaleRequest,
) (*publiraadminv1.GetTenantDefaultLocaleResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	defaultLocale, supportedLocales, err := s.tenantLocales(ctx, tenant)
	if err != nil {
		return nil, err
	}

	return &publiraadminv1.GetTenantDefaultLocaleResponse{
		DefaultLocale:    defaultLocale,
		SupportedLocales: supportedLocales,
	}, nil
}

// tenantLocales resolves the stored default locale and the locales the
// tenant's site offers, failing on either rather than answering a language the
// tenant did not choose.
func (s *adminServer) tenantLocales(ctx context.Context, tenant dbmodels.Tenant) (string, []string, error) {
	defaultLocale, err := locale.Resolve(tenant.DefaultLocale)
	if err != nil {
		return "", nil, s.internalError(ctx, "tenant default locale is not a supported locale", err, "tenant_id", tenant.ID.String())
	}
	supportedLocales, err := locale.ResolveSupported(tenant.SupportedLocales)
	if err != nil {
		return "", nil, s.internalError(ctx, "tenant supported locales name an unsupported locale", err, "tenant_id", tenant.ID.String())
	}
	return defaultLocale, supportedLocales, nil
}

func (s *adminServer) UpdateTenantDefaultLocale(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantDefaultLocaleRequest,
) (*publiraadminv1.UpdateTenantDefaultLocaleResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	defaultLocale, err := locale.Normalize(req.DefaultLocale)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
	}
	supportedLocales, err := locale.NormalizeSupported(defaultLocale, req.SupportedLocales)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
	}

	var updated dbmodels.Tenant
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		row, err := s.queriesFor(txCtx).UpdateTenantDefaultLocale(txCtx, dbmodels.UpdateTenantDefaultLocaleParams{
			ID:               tenant.ID,
			DefaultLocale:    defaultLocale,
			SupportedLocales: supportedLocales,
		})
		if errors.Is(err, sql.ErrNoRows) {
			updated, err = s.unchangedTenant(txCtx, tenant.ID)
			return nil, err
		}
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to update tenant default locale", err, "tenant_id", tenant.ID.String())
		}
		updated = row
		if err := s.writeTenantSettingAudit(txCtx, tenant, session, "tenant_default_locale_updated", "tenant_default_locale"); err != nil {
			return nil, err
		}
		// A series with no translation in a language is searched there by
		// the one in the default locale, else the oldest in a locale the
		// tenant offers, so every document of the tenant moves with both. The sync is queued for every save that changed the
		// row rather than only for one whose default differs from the tenant
		// read before this transaction: a concurrent save may have moved the
		// default since, and this one may be moving it back.
		if err := catalogindex.Queue(txCtx, s.queriesFor(txCtx), tenant.ID, catalogindex.TenantRef(tenant.ID)); err != nil {
			return nil, s.internalDBError(ctx, "failed to queue the search index sync for the default locale", err, "tenant_id", tenant.ID.String())
		}
		return tenantDefaultLocaleRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	// The stored row rather than the request: what the console renders next is
	// what the update actually persisted.
	savedLocale, savedSupportedLocales, err := s.tenantLocales(ctx, updated)
	if err != nil {
		return nil, err
	}

	return &publiraadminv1.UpdateTenantDefaultLocaleResponse{
		DefaultLocale:    savedLocale,
		SupportedLocales: savedSupportedLocales,
	}, nil
}

// tenantCommentSettingsRevalidateTags names the public site caches that decide
// whether an episode page offers commenting at all. GetSeriesDetail resolves a
// series override against this tenant default, and the episode page reads that
// resolved mode, so dropping only the site entry would leave every series page
// serving the previous value. The threshold beside the mode never leaves this
// API, and the card saves the pair, so one drop covers the save either way.
func tenantCommentSettingsRevalidateTags(tenantID string) []string {
	normalizedTenantID := strings.TrimSpace(tenantID)
	return []string{
		fmt.Sprintf("tenant:%s:site", normalizedTenantID),
		fmt.Sprintf("tenant:%s:series:detail", normalizedTenantID),
	}
}

// maxCommentAutoHideReportThreshold is the largest automatic removal threshold
// the console accepts.
//
// The setting exists to take an obviously bad comment down before staff are
// awake, and a threshold no episode's readership could reach turns it off
// while still reading as if it were on. A tenant that wants no automatic
// removal says so with 0, which is the answer the card offers.
const maxCommentAutoHideReportThreshold = uint32(1000)

// defaultCommentAutoHideReportThreshold is what a tenant with no config row
// yet is told its threshold is.
//
// It mirrors the column default of
// `tenant_config.comment_auto_hide_report_threshold`, because the row this
// console writes for such a tenant is the row that default would have
// produced: reporting anything else would show a number the very next save
// contradicts. TestDBTenantCommentSettingsDefaultsMatchTheColumnDefaults holds
// the two together.
const defaultCommentAutoHideReportThreshold = uint32(3)

// commentAutoHideReportThresholdFromStored widens the stored count into the
// unsigned one the API speaks.
//
// The column is CHECK-ed non-negative, so a negative value is a database no
// longer holding what the schema says it holds. It fails the read rather than
// being clamped to 0, which would quietly report the automatic removal as
// turned off for a tenant that never turned it off.
func commentAutoHideReportThresholdFromStored(stored int32) (uint32, error) {
	if stored < 0 {
		return 0, fmt.Errorf("stored comment auto hide report threshold is negative: %d", stored)
	}
	return uint32(stored), nil
}

func (s *adminServer) GetTenantCommentSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantCommentSettingsRequest,
) (*publiraadminv1.GetTenantCommentSettingsResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	config, err := s.queriesFor(ctx).GetTenantConfigByTenantID(ctx, tenant.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// A tenant with no config row has chosen nothing about commenting,
			// which is the answer the columns' own defaults give too.
			return &publiraadminv1.GetTenantCommentSettingsResponse{
				AutoHideReportThreshold: defaultCommentAutoHideReportThreshold,
				CommentMode:             publiratypesv1.CommentMode_COMMENT_MODE_DISABLED,
			}, nil
		}
		return nil, s.internalDBError(ctx, "failed to get tenant comment settings", err, "tenant_id", tenant.ID.String())
	}

	mode, err := protomapper.CommentModeFromStored(config.CommentMode)
	if err != nil {
		return nil, s.internalError(ctx, "tenant comment mode is not a supported mode", err, "tenant_id", tenant.ID.String())
	}
	threshold, err := commentAutoHideReportThresholdFromStored(config.CommentAutoHideReportThreshold)
	if err != nil {
		return nil, s.internalError(ctx, "tenant comment auto hide report threshold is out of range", err, "tenant_id", tenant.ID.String())
	}

	return &publiraadminv1.GetTenantCommentSettingsResponse{
		AutoHideReportThreshold: threshold,
		CommentMode:             mode,
	}, nil
}

func (s *adminServer) UpdateTenantCommentSettings(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantCommentSettingsRequest,
) (*publiraadminv1.UpdateTenantCommentSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	stored, err := protomapper.CommentModeToStored(req.CommentMode)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
	}
	if req.AutoHideReportThreshold > maxCommentAutoHideReportThreshold {
		return nil, connect.Errorf(connect.CodeInvalidArgument, "auto hide report threshold must be at most %d", maxCommentAutoHideReportThreshold)
	}

	// An upsert rather than an update: commenting can be the first thing a
	// tenant saves about itself, and a console that refused to turn it on until
	// the site copy had been filled in would be tying together two decisions
	// that have nothing to do with each other.
	var updated dbmodels.TenantConfig
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		current, err := s.lockTenantConfig(txCtx, tenant.ID)
		if err != nil {
			return nil, err
		}
		if current.CommentMode == stored && current.CommentAutoHideReportThreshold == int32(req.AutoHideReportThreshold) {
			updated = current
			return nil, nil
		}
		row, err := s.queriesFor(txCtx).UpsertTenantCommentSettings(txCtx, dbmodels.UpsertTenantCommentSettingsParams{
			CommentAutoHideReportThreshold: int32(req.AutoHideReportThreshold),
			CommentMode:                    stored,
			TenantID:                       tenant.ID,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to update tenant comment settings", err, "tenant_id", tenant.ID.String())
		}
		updated = row
		if err := s.writeTenantSettingAudit(txCtx, tenant, session, "tenant_comment_settings_updated", "tenant_comment_settings"); err != nil {
			return nil, err
		}
		return tenantCommentSettingsRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	// The stored row rather than the request: what the console renders next is
	// what the update actually persisted.
	saved, err := protomapper.CommentModeFromStored(updated.CommentMode)
	if err != nil {
		return nil, s.internalError(ctx, "tenant comment mode is not a supported mode", err, "tenant_id", tenant.ID.String())
	}
	savedThreshold, err := commentAutoHideReportThresholdFromStored(updated.CommentAutoHideReportThreshold)
	if err != nil {
		return nil, s.internalError(ctx, "tenant comment auto hide report threshold is out of range", err, "tenant_id", tenant.ID.String())
	}

	return &publiraadminv1.UpdateTenantCommentSettingsResponse{
		AutoHideReportThreshold: savedThreshold,
		CommentMode:             saved,
	}, nil
}

// tenantAgeVerificationRevalidateTags names the public site caches that decide
// whether the sign-up form asks for a birth date and how a rated series page
// gates itself. The rule rides on the storefront's tenant read and on its
// series reads, so both are dropped: a tenant that starts verifying ages has
// to reach the readers already looking at a rated series, not only the ones
// who arrive next.
func tenantAgeVerificationRevalidateTags(tenantID string) []string {
	normalizedTenantID := strings.TrimSpace(tenantID)
	return []string{
		fmt.Sprintf("tenant:%s:site", normalizedTenantID),
		fmt.Sprintf("tenant:%s:series:list", normalizedTenantID),
		fmt.Sprintf("tenant:%s:series:detail", normalizedTenantID),
	}
}

func (s *adminServer) GetTenantAgeVerification(
	ctx context.Context,
	req *publiraadminv1.GetTenantAgeVerificationRequest,
) (*publiraadminv1.GetTenantAgeVerificationResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}

	config, err := s.queriesFor(ctx).GetTenantConfigByTenantID(ctx, tenant.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// A tenant with no config row has chosen nothing about age
			// verification, which is the answer the column's own default gives
			// too.
			return &publiraadminv1.GetTenantAgeVerificationResponse{
				AgeVerification: publiratypesv1.AgeVerification_AGE_VERIFICATION_NONE,
			}, nil
		}
		return nil, s.internalDBError(ctx, "failed to get tenant age verification", err, "tenant_id", tenant.ID.String())
	}

	rule, err := protomapper.AgeVerificationFromStored(config.AgeVerification)
	if err != nil {
		return nil, s.internalError(ctx, "tenant age verification is not a supported rule", err, "tenant_id", tenant.ID.String())
	}

	return &publiraadminv1.GetTenantAgeVerificationResponse{
		AgeVerification: rule,
	}, nil
}

func (s *adminServer) UpdateTenantAgeVerification(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantAgeVerificationRequest,
) (*publiraadminv1.UpdateTenantAgeVerificationResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	stored, err := protomapper.AgeVerificationToStored(req.AgeVerification)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err.Error()).WithCause(err)
	}

	var updated dbmodels.TenantConfig
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		current, err := s.lockTenantConfig(txCtx, tenant.ID)
		if err != nil {
			return nil, err
		}
		if current.AgeVerification == stored {
			updated = current
			return nil, nil
		}
		row, err := s.queriesFor(txCtx).UpsertTenantAgeVerification(txCtx, dbmodels.UpsertTenantAgeVerificationParams{
			AgeVerification: stored,
			TenantID:        tenant.ID,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to update tenant age verification", err, "tenant_id", tenant.ID.String())
		}
		updated = row
		if err := s.writeTenantSettingAudit(txCtx, tenant, session, "tenant_age_verification_updated", "tenant_age_verification"); err != nil {
			return nil, err
		}
		return tenantAgeVerificationRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	// The stored row rather than the request: what the console renders next is
	// what the update actually persisted.
	saved, err := protomapper.AgeVerificationFromStored(updated.AgeVerification)
	if err != nil {
		return nil, s.internalError(ctx, "tenant age verification is not a supported rule", err, "tenant_id", tenant.ID.String())
	}

	return &publiraadminv1.UpdateTenantAgeVerificationResponse{
		AgeVerification: saved,
	}, nil
}

func (s *adminServer) GetTenantEpisodeReviewSettings(
	ctx context.Context,
	req *publiraadminv1.GetTenantEpisodeReviewSettingsRequest,
) (*publiraadminv1.GetTenantEpisodeReviewSettingsResponse, error) {
	if _, err := s.requireTenantAuditor(ctx); err != nil {
		return nil, err
	}
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	required, err := s.episodeReviewRequired(ctx, tenant.ID)
	if err != nil {
		return nil, err
	}
	return &publiraadminv1.GetTenantEpisodeReviewSettingsResponse{EpisodeReviewRequired: required}, nil
}

func (s *adminServer) UpdateTenantEpisodeReviewSettings(
	ctx context.Context,
	req *publiraadminv1.UpdateTenantEpisodeReviewSettingsRequest,
) (*publiraadminv1.UpdateTenantEpisodeReviewSettingsResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	session, err := s.requireTenantAdmin(ctx)
	if err != nil {
		return nil, err
	}

	// Whether an episode still waiting for approval is going to be published
	// decides the next publication time a series read answers, so a change of
	// the setting drops those reads. What it publishes, the scheduled
	// publication job drops the caches of itself.
	var updated dbmodels.TenantConfig
	if err := s.writeAndRevalidate(ctx, tenant.ID, func(txCtx context.Context) ([]string, error) {
		current, err := s.lockTenantConfig(txCtx, tenant.ID)
		if err != nil {
			return nil, err
		}
		if current.EpisodeReviewRequired == req.EpisodeReviewRequired {
			updated = current
			return nil, nil
		}
		q := s.queriesFor(txCtx)
		row, err := q.UpsertTenantEpisodeReviewRequired(txCtx, dbmodels.UpsertTenantEpisodeReviewRequiredParams{
			TenantID:              tenant.ID,
			EpisodeReviewRequired: req.EpisodeReviewRequired,
		})
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to update tenant episode review settings", err, "tenant_id", tenant.ID.String())
		}
		updated = row
		if req.EpisodeReviewRequired {
			if _, err := q.SubmitScheduledEpisodesForReview(txCtx, tenant.ID); err != nil {
				return nil, s.internalDBError(ctx, "failed to submit the scheduled episodes for review", err, "tenant_id", tenant.ID.String())
			}
		}
		if err := s.writeTenantSettingAudit(txCtx, tenant, session, "tenant_episode_review_settings_updated", "tenant_episode_review_settings"); err != nil {
			return nil, err
		}
		return episodeRevalidateTags(tenant.ID.String()), nil
	}); err != nil {
		return nil, err
	}

	return &publiraadminv1.UpdateTenantEpisodeReviewSettingsResponse{
		EpisodeReviewRequired: updated.EpisodeReviewRequired,
	}, nil
}
