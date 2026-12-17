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
	// The console screens that save the policy are deployed apart from this
	// server and may predate a field, so a request that leaves one out keeps
	// what is stored rather than being refused or switching a requirement off.
	// The stored value is read here and the save is held to expected_revision,
	// so a value another operator saved since the caller's read is refused with
	// the rest of the stale request rather than written back over.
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
	if requested.GetWaitFreeTicketUse() == nil || requested.GetLegalPageAgreement() == nil || requested.GetIdentityLink() == nil || requested.GetIconChange() == nil || requested.GetPasskey() == nil || requested.GetSeriesRemainderCheckout() == nil || requested.GetSubscriptionCheckout() == nil || requested.GetCoinPayment() == nil || requested.GetPurchaseCheckout() == nil || requested.GetPromotionCodeAttempt() == nil || requested.GetApiKeyRequest() == nil || requested.GetContentViewPerClient() == nil || requested.GetPushDevice() == nil || requested.GetFollow() == nil || requested.GetProfileUpdate() == nil || requested.GetMarkAsRead() == nil || requested.GetReadingProgress() == nil || requested.GetCommentWithdrawal() == nil || requested.GetPaymentWebhookPerClient() == nil || requested.GetInboundEmailRepliesPerMessage() == nil || requested.GetInboundEmailRepliesPerTenant() == nil || requested.GetLoginAttemptsPerAccount() == nil || requested.GetLoginAttemptsPerSource() == nil || requested.GetCommunityLimitDefaults().GetNotificationSettings() == nil || requested.GetAnonymousReadLimits() == nil || requested.GetDataExport() == nil || requested.MfaRequiredForPlatformOperator == nil || requested.TenantCoinsAllowed == nil || enablesOperatorMfaWithoutSecrets {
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
		if requested.GetWaitFreeTicketUse() == nil {
			params.Policy.WaitFreeTicketUse = stored.WaitFreeTicketUse
		}
		if requested.GetLegalPageAgreement() == nil {
			params.Policy.LegalPageAgreement = stored.LegalPageAgreement
		}
		if requested.GetIdentityLink() == nil {
			params.Policy.IdentityLink = stored.IdentityLink
		}
		if requested.GetIconChange() == nil {
			params.Policy.IconChange = stored.IconChange
		}
		if requested.GetPasskey() == nil {
			params.Policy.Passkey = stored.Passkey
		}
		if requested.GetSeriesRemainderCheckout() == nil {
			params.Policy.SeriesRemainderCheckout = stored.SeriesRemainderCheckout
		}
		if requested.GetSubscriptionCheckout() == nil {
			params.Policy.SubscriptionCheckout = stored.SubscriptionCheckout
		}
		if requested.GetCoinPayment() == nil {
			params.Policy.CoinPayment = stored.CoinPayment
		}
		if requested.GetPurchaseCheckout() == nil {
			params.Policy.PurchaseCheckout = stored.PurchaseCheckout
		}
		if requested.GetPromotionCodeAttempt() == nil {
			params.Policy.PromotionCodeAttempt = stored.PromotionCodeAttempt
		}
		if requested.GetApiKeyRequest() == nil {
			params.Policy.APIKeyRequest = stored.APIKeyRequest
		}
		if requested.GetContentViewPerClient() == nil {
			params.Policy.ContentViewPerClient = stored.ContentViewPerClient
		}
		if requested.GetPushDevice() == nil {
			params.Policy.PushDevice = stored.PushDevice
		}
		if requested.GetFollow() == nil {
			params.Policy.Follow = stored.Follow
		}
		if requested.GetProfileUpdate() == nil {
			params.Policy.ProfileUpdate = stored.ProfileUpdate
		}
		if requested.GetMarkAsRead() == nil {
			params.Policy.MarkAsRead = stored.MarkAsRead
		}
		if requested.GetReadingProgress() == nil {
			params.Policy.ReadingProgress = stored.ReadingProgress
		}
		if requested.GetCommentWithdrawal() == nil {
			params.Policy.CommentWithdrawal = stored.CommentWithdrawal
		}
		if requested.GetPaymentWebhookPerClient() == nil {
			params.Policy.PaymentWebhookPerClient = stored.PaymentWebhookPerClient
		}
		if requested.GetInboundEmailRepliesPerMessage() == nil {
			params.Policy.InboundEmailRepliesPerMessage = stored.InboundEmailRepliesPerMessage
		}
		if requested.GetInboundEmailRepliesPerTenant() == nil {
			params.Policy.InboundEmailRepliesPerTenant = stored.InboundEmailRepliesPerTenant
		}
		if requested.GetLoginAttemptsPerAccount() == nil {
			params.Policy.LoginAttemptsPerAccount = stored.LoginAttemptsPerAccount
		}
		if requested.GetLoginAttemptsPerSource() == nil {
			params.Policy.LoginAttemptsPerSource = stored.LoginAttemptsPerSource
		}
		if requested.GetCommunityLimitDefaults().GetNotificationSettings() == nil {
			params.Policy.Community.NotificationSettingsUpdate = stored.Community.NotificationSettingsUpdate
		}
		if requested.GetAnonymousReadLimits() == nil {
			params.Policy.AnonymousReads = stored.AnonymousReads
		}
		if requested.GetDataExport() == nil {
			params.Policy.DataExport = stored.DataExport
		}
		if requested.MfaRequiredForPlatformOperator == nil {
			params.Policy.MFARequiredForPlatformOperator = stored.MFARequiredForPlatformOperator
		}
		if requested.TenantCoinsAllowed == nil {
			params.Policy.TenantCoinsAllowed = stored.TenantCoinsAllowed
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
