package main

import (
	"log/slog"

	"github.com/publira/publira/server/internal/revalidate"
	"github.com/publira/publira/server/internal/secretenv"
)

// newRevalidateClient builds the one client a process sends Next.js cache tags
// with, and logs which web apps it sends them to. A deployment without a token
// gets a nil client, which makes every drop a no-op; a token with no usable
// destination is an error the process refuses to start on.
func newRevalidateClient(logger *slog.Logger) (*revalidate.Client, error) {
	token, err := secretenv.Lookup("PUBLIRA_REVALIDATE_TOKEN")
	if err != nil {
		return nil, err
	}
	client, err := revalidate.NewClient(token, logger)
	if err != nil {
		return nil, err
	}
	if client == nil {
		logger.Info("next revalidate is disabled", "reason", "neither PUBLIRA_REVALIDATE_TOKEN nor PUBLIRA_REVALIDATE_TOKEN_FILE is set")
		return nil, nil
	}
	logger.Info("next revalidate is enabled", "destinations", client.Destinations())
	return client, nil
}
