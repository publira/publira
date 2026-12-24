package mailsuppression

import (
	"errors"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/mailevent"
)

// RefusalError reports why [Receiver.Receive] refused a provider's request, and
// nil for a failure of the server's own.
func RefusalError(err error) *connect.Error {
	switch {
	case errors.Is(err, ErrUnknownProvider):
		return connect.NewError(connect.CodeNotFound, "mail event provider not found")
	case errors.Is(err, mailevent.ErrInvalidSignature):
		return connect.NewError(connect.CodeUnauthenticated, "invalid mail event webhook signature")
	case errors.Is(err, mailevent.ErrMalformedRequest):
		return connect.NewError(connect.CodeInvalidArgument, "invalid mail event webhook")
	case errors.Is(err, mailevent.ErrProviderUnavailable):
		return connect.NewError(connect.CodeUnavailable, "mail event provider is unavailable")
	}
	return nil
}
