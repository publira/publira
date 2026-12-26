package outbox

import (
	"database/sql"
	"log/slog"
	"net/http"
	"net/netip"
	"net/url"
	"time"

	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/mailevent"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/secretcrypto"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/tenantorigin"
)

// HandlerConfig is what the worker resolves once at startup for its handlers.
// Every constructor takes the whole of it and its handler reads the fields it
// needs, so a dependency is wired in one place whichever handlers use it. A
// tenant's settings and credentials are not among them: those are read per
// event.
//
// A handler built without a dependency it needs answers its events [Blocked],
// unless the field says what its absence means.
type HandlerConfig struct {
	DB        *sql.DB
	Encryptor secretcrypto.SecretManager
	// Logger is slog.Default when nil.
	Logger *slog.Logger

	Mailer internalsmtp.RenderedSender
	// Renderer adds the HTML part of a mail. Nil sends every mail as text
	// alone.
	Renderer emailrenderer.Renderer
	// PlatformAppURL is the origin the Platform Console's links are built on,
	// read once by [PlatformAppURLFromEnv].
	PlatformAppURL *url.URL
	// TenantURLScheme is the scheme the links to a tenant's site and console
	// are built on, read once by tenantorigin.SchemeFromEnv.
	TenantURLScheme tenantorigin.Scheme
	// Unsubscribe is required by the notification email handler to sign its
	// one-click unsubscribe URLs.
	Unsubscribe EmailUnsubscribeSigner
	// MailEvents are the providers a relay may report bounces and complaints
	// through. The notification email handler sends each mail with what the
	// relay's provider needs to name the mail in a report.
	MailEvents *mailevent.Registry

	// PushSender and WebPushSender each resolve their credentials per
	// delivery. The push handler needs one of the two.
	PushSender    PushSender
	WebPushSender WebPushSender

	GooglePlay       GooglePlayPurchases
	AppleTokens      AppleTokens
	PaymentProviders *paymentprovider.Registry

	// CacheInvalidator sends the cache drops. Nil is an install with
	// revalidation turned off.
	CacheInvalidator CacheInvalidator
	// CatalogIndexer writes the search documents. Nil is a worker with no index
	// to write to.
	CatalogIndexer CatalogIndexer
	// SearchCacheRecorder records the drop of the searches a written document
	// left stale. Nil is an install with revalidation turned off.
	SearchCacheRecorder CacheInvalidationRecorder

	// WebhookClient sends the webhook deliveries. Nil is
	// tenantwebhooks.NewHTTPClient with WebhookAllowedAddresses; a test sending
	// to a server on the loopback address hands its own.
	WebhookClient *http.Client
	// WebhookAllowedAddresses are the addresses a delivery may reach besides
	// public ones. Empty leaves it public addresses alone.
	WebhookAllowedAddresses []netip.Prefix
	// WebhookNow is the clock a delivery's signature is dated by. Nil is
	// time.Now.
	WebhookNow func() time.Time
}

// WithDefaults answers cfg with a logger to write to. The function that builds
// a handler calls it first, so no handler has to check for a nil one.
func (cfg HandlerConfig) WithDefaults() HandlerConfig {
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	return cfg
}
