package platformapi

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/platformpolicy"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/rpcerrors"
)

func minuteDayToProto(limit platformpolicy.MinuteDay) *publirasplatformv1.MinuteDayLimit {
	return &publirasplatformv1.MinuteDayLimit{PerMinute: int32(limit.PerMinute), PerDay: int32(limit.PerDay)}
}

func hourDayToProto(limit platformpolicy.HourDay) *publirasplatformv1.HourDayLimit {
	return &publirasplatformv1.HourDayLimit{PerHour: int32(limit.PerHour), PerDay: int32(limit.PerDay)}
}

func readLimitsToProto(limits platformpolicy.ReadLimits) *publirasplatformv1.AnonymousReadLimits {
	return &publirasplatformv1.AnonymousReadLimits{PublicApi: int32(limits.PublicAPI), Search: int32(limits.Search), Images: int32(limits.Images)}
}

func platformPolicyToProto(policy platformpolicy.Policy) *publirasplatformv1.PlatformPolicy {
	community := policy.Community
	return &publirasplatformv1.PlatformPolicy{
		MfaRequiredForTenantAdmin:      policy.MFARequiredForTenantAdmin,
		MfaRequiredForPlatformOperator: &policy.MFARequiredForPlatformOperator,
		TenantCoinsAllowed:             &policy.TenantCoinsAllowed,
		PasswordVerification:           minuteDayToProto(policy.PasswordVerification),
		StorePurchaseConfirmation:      minuteDayToProto(policy.StorePurchaseConfirmation),
		WaitFreeTicketUse:              minuteDayToProto(policy.WaitFreeTicketUse),
		LegalPageAgreement:             minuteDayToProto(policy.LegalPageAgreement),
		IdentityLink:                   minuteDayToProto(policy.IdentityLink),
		IconChange:                     minuteDayToProto(policy.IconChange),
		Passkey:                        minuteDayToProto(policy.Passkey),
		SeriesRemainderCheckout:        minuteDayToProto(policy.SeriesRemainderCheckout),
		SubscriptionCheckout:           minuteDayToProto(policy.SubscriptionCheckout),
		CoinPayment:                    minuteDayToProto(policy.CoinPayment),
		PurchaseCheckout:               minuteDayToProto(policy.PurchaseCheckout),
		PromotionCodeAttempt:           minuteDayToProto(policy.PromotionCodeAttempt),
		ApiKeyRequest:                  minuteDayToProto(policy.APIKeyRequest),
		ContentViewPerClient:           minuteDayToProto(policy.ContentViewPerClient),
		PushDevice:                     minuteDayToProto(policy.PushDevice),
		Follow:                         minuteDayToProto(policy.Follow),
		ProfileUpdate:                  minuteDayToProto(policy.ProfileUpdate),
		MarkAsRead:                     minuteDayToProto(policy.MarkAsRead),
		ReadingProgress:                minuteDayToProto(policy.ReadingProgress),
		CommentWithdrawal:              minuteDayToProto(policy.CommentWithdrawal),
		PaymentWebhookPerClient:        minuteDayToProto(policy.PaymentWebhookPerClient),
		InboundEmailRepliesPerMessage:  hourDayToProto(policy.InboundEmailRepliesPerMessage),
		InboundEmailRepliesPerTenant:   hourDayToProto(policy.InboundEmailRepliesPerTenant),
		LoginAttemptsPerAccount:        minuteDayToProto(policy.LoginAttemptsPerAccount),
		LoginAttemptsPerSource:         hourDayToProto(policy.LoginAttemptsPerSource),
		DataExport:                     hourDayToProto(policy.DataExport),
		MailRequestsPerAddress:         hourDayToProto(policy.MailRequestsPerAddress),
		MailRequestsPerSource:          hourDayToProto(policy.MailRequestsPerSource),
		CommunityLimitDefaults: &publirasplatformv1.CommunityLimitDefaults{
			CommentPost:                   minuteDayToProto(community.CommentPost),
			CommentReport:                 minuteDayToProto(community.CommentReport),
			DuplicateCommentWindowMinutes: int32(community.DuplicateCommentWindow / time.Minute),
			EpisodeRating:                 minuteDayToProto(community.EpisodeRating),
			ContactMessagePerAccount:      hourDayToProto(community.ContactMessagePerAccount),
			ContactMessagePerClient:       hourDayToProto(community.ContactMessagePerClient),
			ViewerPreferences:             minuteDayToProto(community.ViewerPreferencesUpdate),
			NotificationSettings:          minuteDayToProto(community.NotificationSettingsUpdate),
		},
		AnonymousReadLimits:       readLimitsToProto(policy.AnonymousReads),
		DisposableEmailDomainsUrl: policy.DisposableEmailDomainsURL,
	}
}

func minuteDayFromProto(limit *publirasplatformv1.MinuteDayLimit) platformpolicy.MinuteDay {
	return platformpolicy.MinuteDay{PerMinute: int(limit.GetPerMinute()), PerDay: int(limit.GetPerDay())}
}

func hourDayFromProto(limit *publirasplatformv1.HourDayLimit) platformpolicy.HourDay {
	return platformpolicy.HourDay{PerHour: int(limit.GetPerHour()), PerDay: int(limit.GetPerDay())}
}

func readLimitsFromProto(limits *publirasplatformv1.AnonymousReadLimits) platformpolicy.ReadLimits {
	return platformpolicy.ReadLimits{PublicAPI: int(limits.GetPublicApi()), Search: int(limits.GetSearch()), Images: int(limits.GetImages())}
}

// platformPolicyFromProto reads a request. A missing message reads as zeros,
// which Validate refuses, so an omitted value cannot be saved as a limit.
func platformPolicyFromProto(policy *publirasplatformv1.PlatformPolicy) platformpolicy.Policy {
	community := policy.GetCommunityLimitDefaults()
	return platformpolicy.Policy{
		MFARequiredForTenantAdmin:      policy.GetMfaRequiredForTenantAdmin(),
		MFARequiredForPlatformOperator: policy.GetMfaRequiredForPlatformOperator(),
		TenantCoinsAllowed:             policy.GetTenantCoinsAllowed(),
		PasswordVerification:           minuteDayFromProto(policy.GetPasswordVerification()),
		StorePurchaseConfirmation:      minuteDayFromProto(policy.GetStorePurchaseConfirmation()),
		WaitFreeTicketUse:              minuteDayFromProto(policy.GetWaitFreeTicketUse()),
		LegalPageAgreement:             minuteDayFromProto(policy.GetLegalPageAgreement()),
		IdentityLink:                   minuteDayFromProto(policy.GetIdentityLink()),
		IconChange:                     minuteDayFromProto(policy.GetIconChange()),
		Passkey:                        minuteDayFromProto(policy.GetPasskey()),
		SeriesRemainderCheckout:        minuteDayFromProto(policy.GetSeriesRemainderCheckout()),
		SubscriptionCheckout:           minuteDayFromProto(policy.GetSubscriptionCheckout()),
		CoinPayment:                    minuteDayFromProto(policy.GetCoinPayment()),
		PurchaseCheckout:               minuteDayFromProto(policy.GetPurchaseCheckout()),
		PromotionCodeAttempt:           minuteDayFromProto(policy.GetPromotionCodeAttempt()),
		APIKeyRequest:                  minuteDayFromProto(policy.GetApiKeyRequest()),
		ContentViewPerClient:           minuteDayFromProto(policy.GetContentViewPerClient()),
		PushDevice:                     minuteDayFromProto(policy.GetPushDevice()),
		Follow:                         minuteDayFromProto(policy.GetFollow()),
		ProfileUpdate:                  minuteDayFromProto(policy.GetProfileUpdate()),
		MarkAsRead:                     minuteDayFromProto(policy.GetMarkAsRead()),
		ReadingProgress:                minuteDayFromProto(policy.GetReadingProgress()),
		CommentWithdrawal:              minuteDayFromProto(policy.GetCommentWithdrawal()),
		PaymentWebhookPerClient:        minuteDayFromProto(policy.GetPaymentWebhookPerClient()),
		InboundEmailRepliesPerMessage:  hourDayFromProto(policy.GetInboundEmailRepliesPerMessage()),
		InboundEmailRepliesPerTenant:   hourDayFromProto(policy.GetInboundEmailRepliesPerTenant()),
		LoginAttemptsPerAccount:        minuteDayFromProto(policy.GetLoginAttemptsPerAccount()),
		LoginAttemptsPerSource:         hourDayFromProto(policy.GetLoginAttemptsPerSource()),
		DataExport:                     hourDayFromProto(policy.GetDataExport()),
		MailRequestsPerAddress:         hourDayFromProto(policy.GetMailRequestsPerAddress()),
		MailRequestsPerSource:          hourDayFromProto(policy.GetMailRequestsPerSource()),
		Community: platformpolicy.CommunityLimits{
			CommentPost:                minuteDayFromProto(community.GetCommentPost()),
			CommentReport:              minuteDayFromProto(community.GetCommentReport()),
			DuplicateCommentWindow:     time.Duration(community.GetDuplicateCommentWindowMinutes()) * time.Minute,
			EpisodeRating:              minuteDayFromProto(community.GetEpisodeRating()),
			ContactMessagePerAccount:   hourDayFromProto(community.GetContactMessagePerAccount()),
			ContactMessagePerClient:    hourDayFromProto(community.GetContactMessagePerClient()),
			ViewerPreferencesUpdate:    minuteDayFromProto(community.GetViewerPreferences()),
			NotificationSettingsUpdate: minuteDayFromProto(community.GetNotificationSettings()),
		},
		AnonymousReads:            readLimitsFromProto(policy.GetAnonymousReadLimits()),
		DisposableEmailDomainsURL: policy.GetDisposableEmailDomainsUrl(),
	}
}

func (s *platformServer) GetPlatformPolicy(
	ctx context.Context,
	_ *publirasplatformv1.GetPlatformPolicyRequest,
) (*publirasplatformv1.GetPlatformPolicyResponse, error) {
	policy, revision, err := platformpolicy.Read(ctx, s.queriesFor(ctx))
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read platform policy", err)
	}
	return &publirasplatformv1.GetPlatformPolicyResponse{
		Policy:   platformPolicyToProto(policy),
		Revision: revision,
	}, nil
}

// platformPolicyError maps what platformpolicy refuses to this API's codes,
// naming the request field when the refusal has one.
func (s *platformServer) platformPolicyError(ctx context.Context, err error) error {
	if connectErr := rpcerrors.FromFieldError(err); connectErr != nil {
		return connectErr
	}
	if errors.Is(err, platformpolicy.ErrConflict) {
		return connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	}
	return s.internalDBError(ctx, "failed to save platform policy", err)
}

func (s *platformServer) UpdatePlatformPolicy(
	ctx context.Context,
	req *publirasplatformv1.UpdatePlatformPolicyRequest,
) (*publirasplatformv1.UpdatePlatformPolicyResponse, error) {
	if req.GetPolicy() == nil {
		return nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("policy is required"), platformpolicy.FieldPolicy)
	}
	expectedRevision := req.GetExpectedRevision()
	params := platformpolicy.SaveParams{
		Policy:           platformPolicyFromProto(req.GetPolicy()),
		ExpectedRevision: &expectedRevision,
	}
	// The stored value of each field the request leaves out is read here and the
	// save is held to expected_revision, so a value another operator saved since
	// the caller's read is refused with the rest of the stale request rather
	// than written back over.
	//
	// Requiring the operator factor of an install that cannot seal an
	// authenticator secret would stop every operator who has not enrolled at
	// an enrollment StartMfaEnrollment always refuses, the operator saving it
	// included, so the Platform Console could no longer be signed in to and
	// switch it back off. Switching it on is refused there instead. A
	// requirement already stored is kept, so the rest of the policy can still
	// be saved while it is being switched off.
	requested := req.GetPolicy()
	enablesOperatorMfaWithoutSecrets := requested.GetMfaRequiredForPlatformOperator() && s.encryptor == nil
	omitted := omittedPolicyFields(requested)
	if len(omitted) > 0 || enablesOperatorMfaWithoutSecrets {
		stored, _, err := platformpolicy.Read(ctx, s.queriesFor(ctx))
		if err != nil {
			return nil, s.internalDBError(ctx, "failed to read platform policy", err)
		}
		if enablesOperatorMfaWithoutSecrets && !stored.MFARequiredForPlatformOperator {
			return nil, rpcerrors.NewFieldViolationError(
				connect.CodeFailedPrecondition,
				errors.New("mfa_required_for_platform_operator cannot be switched on while the secret manager is not configured"),
				platformpolicy.FieldPolicy+"."+platformpolicy.FieldMFARequiredForPlatformOperator,
			)
		}
		for _, field := range omitted {
			field.keep(&params.Policy, stored)
		}
	}
	if err := params.Validate(); err != nil {
		return nil, s.platformPolicyError(ctx, err)
	}
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}

	updated, err := platformpolicy.Save(ctx, s.db, s.logger, actor, params, revalidate.RecordCatalogDrop)
	if err != nil {
		return nil, s.platformPolicyError(ctx, err)
	}
	return &publirasplatformv1.UpdatePlatformPolicyResponse{
		Policy:   platformPolicyToProto(platformpolicy.FromConfig(updated)),
		Revision: updated.Revision,
	}, nil
}
