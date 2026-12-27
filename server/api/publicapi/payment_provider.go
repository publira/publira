package publicapi

import (
	"context"
	"errors"
	"slices"
	"strings"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentrecord"
	"github.com/publira/publira/server/internal/paymentsettings"
	"github.com/publira/publira/server/internal/rpcerrors"
)

func paymentsNotConfiguredError() error {
	return connect.NewError(connect.CodeFailedPrecondition, "payments are not configured")
}

func (s *apiServer) paymentStore(ctx context.Context) *paymentsettings.Store {
	return paymentsettings.New(s.queriesFor(ctx), s.encryptor, s.paymentProviders, nil, s.logger)
}

// payments answers the recorder of what a payment provider reports, on the
// request's tenant-scoped connection.
func (s *apiServer) payments(ctx context.Context) *paymentrecord.Recorder {
	return paymentrecord.New(s.queriesFor(ctx), s.beginTenantTx, s.logger)
}

// tenantCurrency answers the currency the tenant sells in, read through
// queries so that a caller inside a transaction reads it there.
func (s *apiServer) tenantCurrency(ctx context.Context, queries Querier, tenantID uuid.UUID) (string, error) {
	currency, err := paymentsettings.TenantCurrency(ctx, queries, tenantID)
	if err != nil {
		return "", s.internalDBError(ctx, "failed to read the tenant currency", err, "tenant_id", tenantID.String())
	}
	return currency, nil
}

// loadCheckoutProvider answers the provider a checkout is sent to, with its
// credentials and the tenant currency it charges in: the one requested names,
// or, when the request names none, the one provider the tenant sells through.
// A provider the tenant does not sell through, and an empty request while it
// sells through more than one, are invalid_argument; a tenant that sells
// through none, or a provider whose credentials do not open, is
// failed_precondition.
func (s *apiServer) loadCheckoutProvider(ctx context.Context, tenantID uuid.UUID, requested string) (paymentprovider.Provider, string, paymentprovider.Credentials, error) {
	store := s.paymentStore(ctx)
	held, err := store.Held(ctx, tenantID)
	if err != nil {
		return nil, "", nil, s.internalDBError(ctx, "failed to list the tenant payment providers", err, "tenant_id", tenantID.String())
	}
	var selling, named []string
	for _, config := range held {
		if _, ok := s.paymentProviders.Lookup(config.Provider); !ok || config.Retired {
			continue
		}
		named = append(named, config.Provider)
		if config.Sells() {
			selling = append(selling, config.Provider)
		}
	}
	chosen := strings.TrimSpace(requested)
	switch {
	case chosen == "" && len(selling) == 1:
		chosen = selling[0]
	case chosen == "" && len(selling) == 0:
		s.logger.WarnContext(ctx, "tenant payment settings are unavailable", "tenant_id", tenantID.String())
		return nil, "", nil, paymentsNotConfiguredError()
	case chosen == "":
		return nil, "", nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("the tenant takes payments through more than one provider, so a checkout names one"), "provider")
	case !slices.Contains(named, chosen):
		return nil, "", nil, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("the tenant takes no payments through the provider"), "provider")
	case !slices.Contains(selling, chosen):
		s.logger.WarnContext(ctx, "tenant payment settings are unavailable", "tenant_id", tenantID.String(), "provider", chosen)
		return nil, "", nil, paymentsNotConfiguredError()
	}
	provider, credentials, err := s.loadPaymentProvider(ctx, tenantID, chosen)
	if err != nil {
		return nil, "", nil, err
	}
	currency, err := store.Currency(ctx, tenantID)
	if err != nil {
		return nil, "", nil, s.internalDBError(ctx, "failed to read the tenant currency", err, "tenant_id", tenantID.String())
	}
	return provider, currency, credentials, nil
}

// loadPaymentProvider answers the provider the tenant holds under providerID,
// retired or not, with its credentials, or failed_precondition when the
// tenant does not hold it or it cannot take payments.
func (s *apiServer) loadPaymentProvider(ctx context.Context, tenantID uuid.UUID, providerID string) (paymentprovider.Provider, paymentprovider.Credentials, error) {
	config, credentials, err := s.paymentStore(ctx).LoadProvider(ctx, tenantID, providerID)
	if err != nil {
		if paymentsettings.IsUnavailable(err) {
			s.logger.WarnContext(ctx, "tenant payment settings are unavailable",
				"tenant_id", tenantID.String(),
				"provider", providerID,
				"error", err,
			)
			return nil, nil, paymentsNotConfiguredError()
		}
		return nil, nil, s.internalDBError(ctx, "failed to load tenant payment settings", err, "tenant_id", tenantID.String())
	}
	provider, ok := s.paymentProviders.Lookup(config.Provider)
	if !ok {
		return nil, nil, paymentsNotConfiguredError()
	}
	return provider, credentials, nil
}
