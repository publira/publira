package publicapi

import (
	"context"
	"strings"

	"github.com/publira/publira/server/internal/maileventsettings"
	"github.com/publira/publira/server/internal/mailsuppression"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

func (s *apiServer) ProcessMailEventWebhook(
	ctx context.Context,
	req *publirav1.ProcessMailEventWebhookRequest,
) (*publirav1.ProcessMailEventWebhookResponse, error) {
	tenant, err := s.tenantByContext(ctx, req.Tenant)
	if err != nil {
		return nil, err
	}
	provider := strings.TrimSpace(req.Provider)
	receiver := mailsuppression.Receiver{Providers: s.mailEvents, Secrets: s.encryptor, Logger: s.logger}
	err = receiver.Receive(ctx, mailsuppression.Database{Queries: s.queriesFor(ctx), Begin: s.beginTenantTx}, mailsuppression.Webhook{
		Owner:    maileventsettings.OfTenant(tenant.ID),
		Provider: provider,
		Payload:  req.Payload,
		Headers:  req.Headers,
	})
	if refusal := mailsuppression.RefusalError(err); refusal != nil {
		s.logger.WarnContext(ctx, "refused a mail event webhook", "tenant_id", tenant.ID.String(), "provider", provider, "error", err)
		return nil, refusal
	}
	if err != nil {
		return nil, s.internalError(ctx, "failed to process a mail event webhook", err, "tenant_id", tenant.ID.String(), "provider", provider)
	}
	return &publirav1.ProcessMailEventWebhookResponse{}, nil
}
