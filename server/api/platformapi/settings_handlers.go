package platformapi

import (
	"context"
	"database/sql"
	"errors"

	"connectrpc.com/connect/v2"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/platformconfig"
	publiraplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/tenanttz"
)

func platformSettingsFromConfig(config dbmodels.PlatformConfig, currencyLocked bool) (*publiraplatformv1.PlatformSettings, error) {
	defaultLocale, err := locale.Resolve(config.DefaultLocale)
	if err != nil {
		return nil, err
	}
	helpLink, err := platformconfig.HelpLink(config)
	if err != nil {
		return nil, err
	}
	return &publiraplatformv1.PlatformSettings{
		DefaultTimezone:       tenanttz.Resolve(config.DefaultTimezone, nil),
		DefaultLocale:         defaultLocale,
		Revision:              config.Revision,
		DefaultCurrency:       config.DefaultCurrency,
		DefaultCurrencyLocked: currencyLocked,
		HelpLinkPolicy:        helpLinkPolicyToProto(helpLink),
		ConsoleName:           config.ConsoleName.String,
	}, nil
}

var helpLinkModes = map[publiraplatformv1.HelpLinkMode]platformconfig.HelpLinkMode{
	publiraplatformv1.HelpLinkMode_HELP_LINK_MODE_OFFICIAL: platformconfig.HelpLinkOfficial,
	publiraplatformv1.HelpLinkMode_HELP_LINK_MODE_CUSTOM:   platformconfig.HelpLinkCustom,
	publiraplatformv1.HelpLinkMode_HELP_LINK_MODE_DISABLED: platformconfig.HelpLinkDisabled,
}

func helpLinkPolicyToProto(p platformconfig.HelpLinkPolicy) *publiraplatformv1.HelpLinkPolicy {
	for mode, stored := range helpLinkModes {
		if stored == p.Mode {
			return &publiraplatformv1.HelpLinkPolicy{Mode: mode, CustomBaseUrl: p.BaseURL}
		}
	}
	return nil
}

// helpLinkPolicyFromProto answers the policy a request asks to save, or nil
// for one that keeps the stored policy. A mode this build does not know
// reaches [platformconfig.HelpLinkPolicy.Validate] as no mode, which refuses
// it.
func helpLinkPolicyFromProto(p *publiraplatformv1.HelpLinkPolicy) *platformconfig.HelpLinkPolicy {
	if p.GetMode() == publiraplatformv1.HelpLinkMode_HELP_LINK_MODE_UNSPECIFIED {
		return nil
	}
	return &platformconfig.HelpLinkPolicy{Mode: helpLinkModes[p.GetMode()], BaseURL: p.GetCustomBaseUrl()}
}

func (s *platformServer) GetPlatformSettings(
	ctx context.Context,
	_req *publiraplatformv1.GetPlatformSettingsRequest,
) (*publiraplatformv1.GetPlatformSettingsResponse, error) {
	// A settings row that cannot be read, or that names a locale this build has
	// no catalog for, leaves the console nothing to display. It is told so
	// rather than handed a language the operator never saved — which is what it
	// would then offer to save back over the stored one.
	//
	// The row's revision is part of the answer: the console sends it back when
	// it saves one of the two fields, which is what lets the server tell that
	// the other field it names is still the one that was read here.
	//
	// No row at all is the state a platform starts in, and the setup screen
	// reads this before anything is saved, so it is answered as nothing saved
	// and not logged: a fresh install would otherwise log an error on every
	// render of that screen.
	queries := s.queriesFor(ctx)
	config, err := queries.GetPlatformConfig(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, connect.NewError(connect.CodeNotFound, "no platform settings have been saved")
	}
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read platform settings", err)
	}
	currencyLocked, err := platformconfig.CurrencyLocked(ctx, queries)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to read whether the default currency is locked", err)
	}
	settings, err := platformSettingsFromConfig(config, currencyLocked)
	if err != nil {
		return nil, s.internalError(ctx, "failed to resolve platform settings", err)
	}
	return &publiraplatformv1.GetPlatformSettingsResponse{
		Settings: settings,
	}, nil
}

// platformSettingsError maps what platformconfig refuses to this API's codes,
// naming the request field when the refusal has one.
func (s *platformServer) platformSettingsError(ctx context.Context, err error) error {
	if connectErr := rpcerrors.FromFieldError(err); connectErr != nil {
		return connectErr
	}
	if errors.Is(err, platformconfig.ErrDefaultCurrencyLocked) {
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonDefaultCurrencyLocked)
	}
	if errors.Is(err, platformconfig.ErrConflict) {
		return connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
	}
	return s.internalDBError(ctx, "failed to save platform settings", err)
}

func (s *platformServer) UpdatePlatformSettings(
	ctx context.Context,
	req *publiraplatformv1.UpdatePlatformSettingsRequest,
) (*publiraplatformv1.UpdatePlatformSettingsResponse, error) {
	expectedRevision := req.GetExpectedRevision()
	params := platformconfig.SaveParams{
		DefaultTimezone:  req.GetDefaultTimezone(),
		DefaultLocale:    req.GetDefaultLocale(),
		DefaultCurrency:  req.GetDefaultCurrency(),
		HelpLink:         helpLinkPolicyFromProto(req.GetHelpLinkPolicy()),
		ConsoleName:      req.ConsoleName,
		ExpectedRevision: &expectedRevision,
	}
	if _, err := params.Validate(); err != nil {
		return nil, s.platformSettingsError(ctx, err)
	}
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}

	updated, err := platformconfig.Save(ctx, s.db, s.logger, actor, params, revalidate.RecordSiteDrop)
	if err != nil {
		return nil, s.platformSettingsError(ctx, err)
	}
	settings, err := platformSettingsFromConfig(updated.PlatformConfig, updated.CurrencyLocked)
	if err != nil {
		return nil, s.internalError(ctx, "failed to resolve platform settings", err)
	}
	return &publiraplatformv1.UpdatePlatformSettingsResponse{
		Settings: settings,
	}, nil
}
