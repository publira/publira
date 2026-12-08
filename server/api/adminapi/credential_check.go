package adminapi

import (
	"context"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/tenantapikeys"
)

// credentialInterceptor refuses a call whose bearer token is none this
// namespace issues or stores — an operator's session, a tenant's API key, the
// web apps' service token — and does so from the headers, before anything of
// the request is read. The interceptors after it take the tenant from the
// message, so they read and decode the whole of it first, and a procedure that
// carries an upload reads up to its read limit: this is what keeps that to the
// callers who hold a credential.
//
// It checks only that the credential is genuine. Whether it belongs to the
// tenant the request names, whether its account may still act there, and
// whether it reaches the procedure called stay with the session context
// builder, which knows the tenant.
func (s *adminServer) credentialInterceptor() connect.ServerInterceptor {
	return func(next connect.ServerFunc) connect.ServerFunc {
		return func(ctx context.Context, spec connect.Spec, stream connect.ServerStream) error {
			if err := s.checkCredential(ctx); err != nil {
				return err
			}
			return next(ctx, spec, stream)
		}
	}
}

func (s *adminServer) checkCredential(ctx context.Context) error {
	bearer, ok := auth.BearerTokenFromHeader(rpcmiddleware.RequestHeader(ctx))
	if !ok {
		return invalidSessionError()
	}
	if tenantapikeys.Looks(bearer) {
		prefix, ok := tenantapikeys.Parse(bearer)
		if !ok {
			return invalidAPIKeyError()
		}
		live, err := s.queries.TenantApiKeyIsLive(ctx, dbmodels.TenantApiKeyIsLiveParams{
			Prefix:  prefix,
			KeyHash: tenantapikeys.Hash(bearer),
		})
		if err != nil {
			return s.internalDBError(ctx, "failed to check an API key", err)
		}
		if !live {
			return invalidAPIKeyError()
		}
		return nil
	}
	if s.serviceToken.Matches(bearer) {
		return nil
	}
	if _, err := s.tokens.Verify(bearer, auth.AudienceAdmin); err != nil {
		return invalidSessionError()
	}
	return nil
}
