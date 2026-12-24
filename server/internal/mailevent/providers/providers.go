// Package providers lists the mail event providers this build ships.
package providers

import (
	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/mailevent/mailgun"
	"github.com/publira/publira/server/internal/mailevent/sendgrid"
	"github.com/publira/publira/server/internal/mailevent/ses"
)

// Registry answers every provider a relay may report through.
func Registry() *mailevent.Registry {
	return mailevent.NewRegistry(
		mailgun.New(),
		sendgrid.New(),
		ses.New(),
	)
}
