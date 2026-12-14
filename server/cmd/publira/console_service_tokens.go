package main

import (
	"fmt"
	"log/slog"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/secretenv"
)

// consoleServiceTokens are the credentials the two consoles call their APIs'
// shared reads with, each as itself rather than as an operator.
type consoleServiceTokens struct {
	// web is web-admin's, for the admin API's tenant-level reads.
	web *auth.ServiceToken
	// platform is web-platform's, for the platform API's platform-level reads
	// and the creation of the first operator.
	platform *auth.ServiceToken
}

// newConsoleServiceTokens reads the token of each console whose API this
// process serves, and only those. They are separate values so that each
// console holds a credential for its own API alone: the platform API's reads
// span every tenant, their operators and readers included, which the tenant
// console has no call to read. An unset one leaves its API to operator
// sessions alone.
func newConsoleServiceTokens(logger *slog.Logger, admin, platform bool) (consoleServiceTokens, error) {
	var tokens consoleServiceTokens
	var webRaw, platformRaw string
	if admin {
		raw, err := secretenv.Lookup("PUBLIRA_WEB_SERVICE_TOKEN")
		if err != nil {
			return consoleServiceTokens{}, err
		}
		webRaw = raw
		tokens.web, err = newServiceToken(logger, "web service token", "PUBLIRA_WEB_SERVICE_TOKEN", webRaw)
		if err != nil {
			return consoleServiceTokens{}, err
		}
	}
	if platform {
		raw, err := secretenv.Lookup("PUBLIRA_PLATFORM_SERVICE_TOKEN")
		if err != nil {
			return consoleServiceTokens{}, err
		}
		platformRaw = raw
		tokens.platform, err = newServiceToken(logger, "platform service token", "PUBLIRA_PLATFORM_SERVICE_TOKEN", platformRaw)
		if err != nil {
			return consoleServiceTokens{}, err
		}
	}
	// One value for both is accepted, so that an install can move the two
	// apart a process at a time, but it leaves them one credential.
	if tokens.web != nil && tokens.platform != nil && webRaw == platformRaw {
		logger.Warn("the platform service token is the web service token", "reason", "PUBLIRA_PLATFORM_SERVICE_TOKEN equals PUBLIRA_WEB_SERVICE_TOKEN, so web-admin's token also reaches the platform API")
	}
	return tokens, nil
}

// newServiceToken refuses a token too short to resist guessing, naming the
// variable, so the process stops at startup rather than serving behind it.
func newServiceToken(logger *slog.Logger, name, variable, raw string) (*auth.ServiceToken, error) {
	token, err := auth.NewServiceToken(raw)
	if err != nil {
		return nil, fmt.Errorf("%s %w", variable, err)
	}
	if token == nil {
		logger.Info(name+" is disabled", "reason", "neither "+variable+" nor "+variable+secretenv.FileSuffix+" is set")
		return nil, nil
	}
	logger.Info(name + " is enabled")
	return token, nil
}
