package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/maileventsettings"
	"github.com/publira/publira/server/internal/mailsuppression"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
	"github.com/publira/publira/server/internal/secretupdate"
)

func (s *platformServer) ListPlatformMailEventProviders(
	_ context.Context,
	_ *publirasplatformv1.ListPlatformMailEventProvidersRequest,
) (*publirasplatformv1.ListPlatformMailEventProvidersResponse, error) {
	return &publirasplatformv1.ListPlatformMailEventProvidersResponse{
		Providers: maileventsettings.ProvidersProto(s.mailEvents),
	}, nil
}

func (s *platformServer) GetPlatformMailEventSettings(
	ctx context.Context,
	_ *publirasplatformv1.GetPlatformMailEventSettingsRequest,
) (*publirasplatformv1.GetPlatformMailEventSettingsResponse, error) {
	settings, err := maileventsettings.Get(ctx, s.queriesFor(ctx), s.mailEvents, maileventsettings.Platform)
	if err != nil {
		return nil, s.internalDBError(ctx, "failed to get platform mail event settings", err)
	}
	return &publirasplatformv1.GetPlatformMailEventSettingsResponse{Settings: settings.Proto()}, nil
}

func (s *platformServer) UpdatePlatformMailEventSettings(
	ctx context.Context,
	req *publirasplatformv1.UpdatePlatformMailEventSettingsRequest,
) (*publirasplatformv1.UpdatePlatformMailEventSettingsResponse, error) {
	actor, err := s.auditActor(ctx)
	if err != nil {
		return nil, err
	}
	fields := make([]maileventsettings.FieldUpdate, 0, len(req.GetFields()))
	for _, field := range req.GetFields() {
		fields = append(fields, maileventsettings.FieldUpdate{
			Name:  field.GetName(),
			Mode:  secretupdate.Mode(field.GetMode()),
			Value: field.GetValue(),
		})
	}
	saved, err := s.savePlatformMailEventSettings(ctx, actor, maileventsettings.SaveParams{
		Provider:         req.GetProvider(),
		Enabled:          req.GetEnabled(),
		Fields:           fields,
		ExpectedRevision: req.GetExpectedRevision(),
	})
	if err != nil {
		if errors.Is(err, maileventsettings.ErrConflict) {
			return nil, connect.NewError(connect.CodeFailedPrecondition, err.Error()).WithCause(err)
		}
		if refusal := maileventsettings.RefusalError(err); refusal != nil {
			return nil, refusal
		}
		return nil, s.internalDBError(ctx, "failed to save platform mail event settings", err)
	}
	return &publirasplatformv1.UpdatePlatformMailEventSettingsResponse{Settings: saved.Proto()}, nil
}

// savePlatformMailEventSettings saves p and files its entry in one
// transaction.
func (s *platformServer) savePlatformMailEventSettings(ctx context.Context, actor auditlog.PlatformActor, p maileventsettings.SaveParams) (maileventsettings.Settings, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return maileventsettings.Settings{}, fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback() //nolint:errcheck
	q := dbmodels.New(tx)
	saved, changes, err := maileventsettings.Save(ctx, q, s.mailEvents, s.encryptor, maileventsettings.Platform, p)
	if err != nil || changes == "" {
		return saved, err
	}
	if err := auditlog.WritePlatform(ctx, q, s.logger, actor.Entry(auditlog.PlatformEntry{
		Action:     maileventsettings.ActionPlatformUpdated,
		TargetType: maileventsettings.TargetType,
		TargetID:   "platform",
		Outcome:    auditlog.OutcomeSuccess,
		Reason:     changes,
	})); err != nil {
		return maileventsettings.Settings{}, fmt.Errorf("audit %s: %w", maileventsettings.ActionPlatformUpdated, err)
	}
	if err := tx.Commit(); err != nil {
		return maileventsettings.Settings{}, fmt.Errorf("commit: %w", err)
	}
	return saved, nil
}

func (s *platformServer) ProcessPlatformMailEventWebhook(
	ctx context.Context,
	req *publirasplatformv1.ProcessPlatformMailEventWebhookRequest,
) (*publirasplatformv1.ProcessPlatformMailEventWebhookResponse, error) {
	provider := strings.TrimSpace(req.GetProvider())
	receiver := mailsuppression.Receiver{Providers: s.mailEvents, Secrets: s.encryptor, Logger: s.logger}
	err := receiver.Receive(ctx, mailsuppression.Database{
		Queries: s.queriesFor(ctx),
		Begin:   func(ctx context.Context) (*sql.Tx, error) { return s.db.BeginTx(ctx, nil) },
	}, mailsuppression.Webhook{
		Owner:    maileventsettings.Platform,
		Provider: provider,
		Payload:  req.GetPayload(),
		Headers:  req.GetHeaders(),
	})
	if refusal := mailsuppression.RefusalError(err); refusal != nil {
		s.logger.WarnContext(ctx, "refused a platform mail event webhook", "provider", provider, "error", err)
		return nil, refusal
	}
	if err != nil {
		return nil, s.internalError(ctx, "failed to process a platform mail event webhook", err, "provider", provider)
	}
	return &publirasplatformv1.ProcessPlatformMailEventWebhookResponse{}, nil
}
