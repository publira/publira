package adminapi

import (
	"context"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/auth"
	publiraadminv1connect "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1/publiraadminv1connect"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantapikeys"
)

// serviceProcedures are the reads a web app may make with its service token:
// ones whose answer is the same for every operator of the tenant, so it can be
// cached per tenant. Nothing that writes, depends on the caller's role, or
// embeds a per-user credential belongs here; GetCreator answers a creator's
// linked accounts to a tenant admin alone, so it stays off.
var serviceProcedures = map[string]struct{}{
	publiraadminv1connect.AdminGenreServiceListGenresProcedure:                           {},
	publiraadminv1connect.AdminCreatorRoleServiceListCreatorRolesProcedure:               {},
	publiraadminv1connect.AdminCreatorServiceListCreatorsProcedure:                       {},
	publiraadminv1connect.AdminLabelServiceListLabelsProcedure:                           {},
	publiraadminv1connect.AdminLabelServiceGetLabelProcedure:                             {},
	publiraadminv1connect.AdminSeriesServiceListSeriesProcedure:                          {},
	publiraadminv1connect.AdminSeriesServiceGetSeriesProcedure:                           {},
	publiraadminv1connect.AdminSeriesServiceListEpisodesProcedure:                        {},
	publiraadminv1connect.AdminSeriesServiceListEpisodesByPublicationDateProcedure:       {},
	publiraadminv1connect.AdminSeriesServiceGetEpisodeProcedure:                          {},
	publiraadminv1connect.AdminSeriesServiceListEpisodeCreditsProcedure:                  {},
	publiraadminv1connect.AdminSeriesServiceListEpisodeFreeWindowsProcedure:              {},
	publiraadminv1connect.AdminSeriesServiceListEpisodeCampaignPricesProcedure:           {},
	publiraadminv1connect.AdminSeriesServiceGetSeriesWaitFreeSettingsProcedure:           {},
	publiraadminv1connect.AdminSeriesServiceGetSeriesFreeAfterSettingsProcedure:          {},
	publiraadminv1connect.AdminDashboardServiceGetDashboardProcedure:                     {},
	publiraadminv1connect.AdminAnnouncementServiceListAnnouncementsProcedure:             {},
	publiraadminv1connect.AdminAnnouncementServiceGetAnnouncementProcedure:               {},
	publiraadminv1connect.AdminCampaignBannerServiceListCampaignBannersProcedure:         {},
	publiraadminv1connect.AdminCoinServiceListCoinPacksProcedure:                         {},
	publiraadminv1connect.AdminCoinServiceGetTenantCoinSettingsProcedure:                 {},
	publiraadminv1connect.TenantBrandMarkServiceListTenantBrandMarksProcedure:            {},
	publiraadminv1connect.AdminCreatorServiceListCreatorCreditsProcedure:                 {},
	publiraadminv1connect.AdminSeriesServiceListEpisodeReviewsProcedure:                  {},
	publiraadminv1connect.AdminSeriesServiceListEpisodesInReviewProcedure:                {},
	publiraadminv1connect.AdminSeriesServiceListVolumesProcedure:                         {},
	publiraadminv1connect.AdminPagesServiceListPagesProcedure:                            {},
	publiraadminv1connect.AdminPagesServiceGetPageProcedure:                              {},
	publiraadminv1connect.AdminPagesServiceListVersionsProcedure:                         {},
	publiraadminv1connect.AdminPagesServiceListPageTranslationsProcedure:                 {},
	publiraadminv1connect.AdminSubscriptionPlanServiceListSubscriptionPlanNamesProcedure: {},
	publiraadminv1connect.TenantThemeServiceGetTenantThemeProcedure:                      {},
	publiraadminv1connect.TenantThemeServiceGetTenantDarkThemeProcedure:                  {},
	publiraadminv1connect.TenantSettingsServiceGetTenantReaderIconPolicyProcedure:        {},
	publiraadminv1connect.TenantSettingsServiceListReaderIconPresetsProcedure:            {},
	publiraadminv1connect.TenantSettingsServiceGetTenantPurchaseSettingsProcedure:        {},
	publiraadminv1connect.TenantSettingsServiceGetTenantTaxSettingsProcedure:             {},
	publiraadminv1connect.TenantSettingsServiceGetTenantCrawlerSettingsProcedure:         {},
	publiraadminv1connect.TenantSettingsServiceGetTenantEpisodeReviewSettingsProcedure:   {},
	publiraadminv1connect.TenantSettingsServiceGetTenantEpisodeImageSettingsProcedure:    {},
	publiraadminv1connect.TenantSettingsServiceGetTenantCommentSettingsProcedure:         {},
	publiraadminv1connect.TenantSettingsServiceGetTenantAgeVerificationProcedure:         {},
	publiraadminv1connect.TenantSettingsServiceGetTenantSignUpSettingsProcedure:          {},
	publiraadminv1connect.TenantSettingsServiceGetTenantCreatorPageSettingsProcedure:     {},
	publiraadminv1connect.TenantSettingsServiceGetTenantLegalPagesProcedure:              {},
	publiraadminv1connect.TenantSettingsServiceGetTenantRetentionSettingsProcedure:       {},
	publiraadminv1connect.TenantSettingsServiceGetTenantCommunityLimitSettingsProcedure:  {},
	publiraadminv1connect.TenantSettingsServiceGetTenantMobileAppAssociationProcedure:    {},
}

func serviceProcedureDeniedError() error {
	return connect.NewError(connect.CodePermissionDenied, "procedure is not available to the service credential")
}

// sessionContextBuilder authenticates a request carrying the service token as
// the service principal, one carrying a tenant's API key as that key, and every
// other request as an operator's session, which a procedure in
// stepUpProcedures asks for a step-up token beside.
func (s *adminServer) sessionContextBuilder() rpcmiddleware.UnaryContextBuilder {
	operator := rpcmiddleware.BuildAdminSessionContext(s.authenticateSession)
	steppedUp := rpcmiddleware.BuildAdminSessionContext(s.authenticateSteppedUpSession)
	service := rpcmiddleware.BuildAdminSessionContext(s.authenticateService)
	return func(ctx context.Context, spec connect.Spec, req proto.Message) (context.Context, error) {
		bearer, ok := auth.BearerTokenFromHeader(rpcmiddleware.RequestHeader(ctx))
		if ok && tenantapikeys.Looks(bearer) {
			return s.apiKeyContext(ctx, spec, req)
		}
		if !ok || !s.serviceToken.Matches(bearer) {
			if _, stepUp := stepUpProcedures[spec.Procedure]; stepUp {
				return steppedUp(ctx, spec, req)
			}
			return operator(ctx, spec, req)
		}
		if _, allowed := serviceProcedures[spec.Procedure]; !allowed {
			return nil, serviceProcedureDeniedError()
		}
		return service(ctx, spec, req)
	}
}

func (s *adminServer) authenticateService(
	ctx context.Context,
	tenantCtx *publiratypesv1.TenantContext,
	_ *connect.Header,
) (rpcmiddleware.SessionContext, error) {
	tenant, err := s.tenantByContext(ctx, tenantCtx)
	if err != nil {
		return rpcmiddleware.SessionContext{}, err
	}
	return rpcmiddleware.SessionContext{Tenant: tenant, Service: true}, nil
}
