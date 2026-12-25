package maileventsettings

import (
	"errors"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/mailevent"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// RefusalError reports a refusal of [Save] that both consoles' APIs answer
// alike, and nil for any other error. [ErrConflict] is not among them: only
// the tenant console's API gives it a reason.
func RefusalError(err error) *connect.Error {
	switch {
	case errors.Is(err, ErrValueRequired), errors.Is(err, ErrFieldsRequired):
		return rpcerrors.NewFieldViolationErrorWithReason(connect.CodeInvalidArgument, err, FieldFields, rpcerrors.FieldReasonCredentialRequired)
	case errors.Is(err, ErrValueTooShort):
		return rpcerrors.NewFieldViolationErrorWithReason(connect.CodeInvalidArgument, err, FieldFields, rpcerrors.FieldReasonCredentialTooShort)
	case errors.Is(err, ErrSecretManagerUnavailable):
		return rpcerrors.NewErrorInfoError(connect.CodeFailedPrecondition, err, rpcerrors.ReasonSecretEncryptionUnavailable)
	}
	return rpcerrors.FromFieldError(err)
}

// Proto is s as either console's API answers it.
func (s Settings) Proto() *publirattypesv1.MailEventSettings {
	fields := make([]*publirattypesv1.MailEventCredentialFieldState, 0, len(s.Fields))
	for _, field := range s.Fields {
		fields = append(fields, &publirattypesv1.MailEventCredentialFieldState{
			Name:       field.Name,
			Configured: field.Configured,
			Hint:       field.Hint,
		})
	}
	return &publirattypesv1.MailEventSettings{
		Provider: s.Provider,
		Enabled:  s.Enabled,
		Ready:    s.Ready,
		Fields:   fields,
		Revision: s.Revision,
	}
}

// ProvidersProto is every provider of registry as either console's API answers
// it, in id order.
func ProvidersProto(registry *mailevent.Registry) []*publirattypesv1.MailEventProvider {
	registered := registry.Providers()
	providers := make([]*publirattypesv1.MailEventProvider, 0, len(registered))
	for _, provider := range registered {
		declaration := provider.Declaration()
		fields := make([]*publirattypesv1.MailEventCredentialField, 0, len(declaration.Fields))
		for _, field := range declaration.Fields {
			fields = append(fields, &publirattypesv1.MailEventCredentialField{
				Name:      field.Name,
				Secret:    field.Secret,
				Required:  field.Required,
				MinLength: int32(field.MinLength),
			})
		}
		providers = append(providers, &publirattypesv1.MailEventProvider{
			Id:          declaration.ID,
			DisplayName: declaration.DisplayName,
			Fields:      fields,
			WebhookPath: declaration.WebhookPath(),
		})
	}
	return providers
}
