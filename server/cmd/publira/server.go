package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/netip"
	"os"
	"time"

	"github.com/publira/publira/server/api/adminapi"
	"github.com/publira/publira/server/api/platformapi"
	"github.com/publira/publira/server/api/publicapi"
	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/catalogsearch/sqlbackend"
	"github.com/publira/publira/server/internal/clientip"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/health"
	"github.com/publira/publira/server/internal/httpserver"
	"github.com/publira/publira/server/internal/imageprocessor"
	"github.com/publira/publira/server/internal/imageserver"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/mailguard"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/paymentprovider/providers"
	"github.com/publira/publira/server/internal/platformpolicy"
	"github.com/publira/publira/server/internal/platformsearch"
	"github.com/publira/publira/server/internal/platformstorage"
	"github.com/publira/publira/server/internal/publicaddr"
	"github.com/publira/publira/server/internal/ratelimit"
	"github.com/publira/publira/server/internal/readguard"
	"github.com/publira/publira/server/internal/readreplica"
	"github.com/publira/publira/server/internal/redisurl"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/secretenv"
	"github.com/publira/publira/server/internal/signin"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/sqldb"
	"github.com/publira/publira/server/internal/storage/gcs"
	s3storage "github.com/publira/publira/server/internal/storage/s3"
	"github.com/publira/publira/server/internal/storagesettings"
	"github.com/publira/publira/server/internal/storeclients"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/tenantwebauthn"
)

const (
	defaultAddr = ":8000"

	// Each role's default is its own login, with its development password, on
	// localhost:5432: where an install commonly reaches PostgreSQL, on the same
	// host or through a sidecar in the same Pod. What keeps a forgotten
	// variable from running with more privilege than it should is the role,
	// not the host, so the default fails to authenticate on a real password
	// rather than reaching the database as someone else.
	defaultPublicDBURL   = "postgres://publira_public:publicpass@localhost:5432/publira?sslmode=disable"
	defaultAdminDBURL    = "postgres://publira_admin:adminpass@localhost:5432/publira?sslmode=disable"
	defaultPlatformDBURL = "postgres://publira_platform:platformpass@localhost:5432/publira?sslmode=disable"

	// publicDBReplicaURLEnv names a hot standby the storefront's catalog reads
	// are answered on. It has no development default: unset is no replica, and
	// every read stays on PUBLIRA_PUBLIC_DB_URL.
	publicDBReplicaURLEnv = "PUBLIRA_PUBLIC_DB_REPLICA_URL"
)

// serverRoles is which API surfaces a server process serves. A role is named
// the way the web app that consumes it is, and carries its Connect namespace,
// its share of image delivery, and its database login: storefront is
// publira.v1, the storefront hosts' images, and publira_public; admin is
// publira.admin.v1, the console hosts' images, and publira_admin; platform is
// publira.platform.v1 and publira_platform.
type serverRoles struct {
	storefront bool
	admin      bool
	platform   bool
}

// allServerRoles is what server serves unless --role names some.
var allServerRoles = serverRoles{storefront: true, admin: true, platform: true}

func (r serverRoles) any() bool { return r.storefront || r.admin || r.platform }

// images reports whether the process serves /images: a storefront host's
// images belong to the storefront role and a console host's to the admin role.
func (r serverRoles) images() bool { return r.storefront || r.admin }

// serverServiceNames is one service.name per Connect namespace the roles
// serve, and one for the image routes, so they stay apart in a trace UI now
// that they share a process. The first is the process default.
func serverServiceNames(r serverRoles) []string {
	var names []string
	if r.storefront {
		names = append(names, publicapi.ServiceName)
	}
	if r.admin {
		names = append(names, adminapi.ServiceName)
	}
	if r.platform {
		names = append(names, platformapi.ServiceName)
	}
	if r.images() {
		names = append(names, imageserver.ServiceName)
	}
	return names
}

// buildServer builds the Connect namespaces and image delivery of roles on one
// listener: the reverse proxy forwards /rpc and /images to it as they are, and
// the Next.js apps dial the same /rpc directly. A role the process does not
// serve opens no pool and reads no variable of its own.
func buildServer(deps shared, roles serverRoles) (half, error) {
	cfg, err := loadServerConfig(roles)
	if err != nil {
		return half{}, err
	}

	// One pool per PostgreSQL login, because the login is what the database
	// enforces a namespace's reach with: publira_public and publira_admin are
	// subject to row-level security and publira_platform bypasses it. Which
	// pool a request lands on is decided by the namespace its procedure path
	// names, or for an image by the host it arrived on — a tenant's storefront
	// is answered as publira_public and its console as publira_admin — so a
	// mux entry is also a database role, and image delivery shares the pool of
	// the login it answers as rather than opening a second one for it.
	pools, err := openServerPools(roles, sqldb.Open)
	if err != nil {
		return half{}, failed("failed to initialize db", err)
	}
	built, err := assembleServer(deps, cfg, pools)
	if err != nil {
		_ = pools.close()
		return half{}, err
	}
	addr := addrFromEnv("PUBLIRA_PUBLIC_API_ADDR", defaultAddr)
	return half{
		listeners: []httpserver.Listener{{Name: "server", Server: httpserver.New(addr, built.handler)}},
		drain:     built.drain,
		close:     pools.close,
	}, nil
}

// operatorPasskeysFromEnv reads the address the Platform Console is opened at,
// which its operators' passkeys are bound to. An install that has not named it
// to the server, or opens its console at an address no passkey can be bound to,
// runs without them, and off says why.
func operatorPasskeysFromEnv() (passkeys *tenantwebauthn.RelyingParty, off string, err error) {
	origin, set, err := outbox.PlatformAppURLFromEnv()
	if err != nil {
		return nil, "", err
	}
	if !set {
		return nil, outbox.PlatformAppURLEnv + " is not set", nil
	}
	passkeys, err = tenantwebauthn.PlatformConsole(origin)
	if err != nil {
		return nil, fmt.Sprintf("no passkey can be bound to the host of %s: %v", outbox.PlatformAppURLEnv, err), nil
	}
	return passkeys, "", nil
}

// assembledServer is what the server serves on pools, before it is given a
// listener.
type assembledServer struct {
	handler http.Handler
	drain   []func(context.Context) error
}

// serverConfig is what the server reads from the environment before it opens
// a pool, so a misconfiguration is refused without reaching the database.
type serverConfig struct {
	// tenantURLScheme is the scheme the tenants' hosts are served on.
	tenantURLScheme tenantorigin.Scheme
	// operatorPasskeys is what the Platform Console's passkeys belong to, read
	// where the platform API is served. Nil leaves them off, for the reason
	// operatorPasskeysOff gives.
	operatorPasskeys    *tenantwebauthn.RelyingParty
	operatorPasskeysOff string
	idTokens            signin.VerifierConfig
	payments            *paymentprovider.Registry
	stores              storeclients.Config
	clientIPs           *clientip.Resolver
	tokens              *auth.TokenManager
	// smtpAllowed is where a tenant's SMTP server may be reached besides a
	// public address, read where the tenant console's connection test is
	// served.
	smtpAllowed []netip.Prefix
	// disposableAllowed is where the disposable-domain list may be read from
	// besides a public address, read where the public API or the admin API is
	// served.
	disposableAllowed []netip.Prefix
	// imageCacheTTL is how long a converted image is kept, read where either
	// site's images are served.
	imageCacheTTL time.Duration
	// imageProcessorURL is where images are converted, read where either
	// site's images are served. Empty, they are scaled down in this process.
	imageProcessorURL string
	// readLimiter keeps the counters of the read limit. loadServerConfig leaves
	// it nil, which keeps them where the environment says, in Redis when one is
	// named. Its windows are aligned to the epoch, so a test charging a whole
	// allowance sets one whose clock does not cross a window's boundary.
	readLimiter *ratelimit.Limiter
}

func loadServerConfig(roles serverRoles) (serverConfig, error) {
	// Refused here rather than where Redis is dialled, which falls back to
	// in-process state and would leave the misconfiguration running.
	if _, err := redisurl.FromEnv(); err != nil {
		return serverConfig{}, failed("failed to load config", err)
	}
	// A payment's return URL and a passkey's relying party are built on the
	// tenant's origin, so a scheme no origin can be built on is refused here
	// rather than by the first checkout or sign-in that needs one.
	tenantURLScheme, err := tenantorigin.SchemeFromEnv()
	if err != nil {
		return serverConfig{}, failed("failed to load config", err)
	}
	cfg := serverConfig{tenantURLScheme: tenantURLScheme}
	idTokens, err := signin.VerifierConfigFromEnv()
	if err != nil {
		return serverConfig{}, failed("failed to load config", err)
	}
	cfg.idTokens = idTokens
	if roles.platform {
		cfg.operatorPasskeys, cfg.operatorPasskeysOff, err = operatorPasskeysFromEnv()
		if err != nil {
			return serverConfig{}, failed("failed to load config", err)
		}
	}
	// A purchase in the app is confirmed, and a store's notification read, by
	// the public API alone.
	if roles.storefront {
		stores, err := storeclients.ConfigFromEnv()
		if err != nil {
			return serverConfig{}, failed("failed to load config", err)
		}
		cfg.stores = stores
	}
	// The disposable-domain list is read by the public API, at reader sign-up
	// and email change, and by the admin API, at a member of staff's email
	// change.
	if roles.storefront || roles.admin {
		allowed, err := publicaddr.ParseAllowed(os.Getenv("PUBLIRA_DISPOSABLE_EMAIL_DOMAINS_ALLOWED_ADDRESSES"))
		if err != nil {
			return serverConfig{}, failed("PUBLIRA_DISPOSABLE_EMAIL_DOMAINS_ALLOWED_ADDRESSES is invalid", err)
		}
		cfg.disposableAllowed = allowed
	}
	// Checkout is started by the public API and a refund by the tenant
	// console, so both call the payment providers.
	if roles.storefront || roles.admin {
		payments, err := providers.ConfigFromEnv()
		if err != nil {
			return serverConfig{}, failed("failed to load config", err)
		}
		cfg.payments = providers.New(payments)
	}
	if roles.storefront || roles.admin {
		ttl, err := imageserver.CacheTTLFromEnv()
		if err != nil {
			return serverConfig{}, failed("failed to load config", err)
		}
		cfg.imageCacheTTL = ttl
		processorURL, err := imageprocessor.URLFromEnv()
		if err != nil {
			return serverConfig{}, failed("failed to load config", err)
		}
		cfg.imageProcessorURL = processorURL
	}
	if roles.admin {
		allowed, err := publicaddr.ParseAllowed(os.Getenv("PUBLIRA_SMTP_ALLOWED_ADDRESSES"))
		if err != nil {
			return serverConfig{}, failed("PUBLIRA_SMTP_ALLOWED_ADDRESSES is invalid", err)
		}
		cfg.smtpAllowed = allowed
	}
	clientIPs, err := clientip.FromEnv()
	if err != nil {
		return serverConfig{}, failed("failed to load config", err)
	}
	cfg.clientIPs = clientIPs
	tokens, err := auth.NewTokenManagerFromEnv()
	if err != nil {
		return serverConfig{}, failed("failed to initialize access token manager", err)
	}
	cfg.tokens = tokens
	return cfg, nil
}

// servedAPIs is what a process serves, nil where its role is not served.
type servedAPIs struct {
	public   *publicapi.API
	admin    *adminapi.API
	platform *platformapi.API
	images   *imageserver.Server
}

// assembleServer builds the API and image delivery of the roles whose pools
// are open. Every read is made on the pool of the surface it serves, the
// platform's settings among them, so which pools a request reaches follows
// from what it asks for, and a role's pool is the whole of what it needs.
func assembleServer(deps shared, cfg serverConfig, pools serverPools) (assembledServer, error) {
	logger := deps.logger
	tokens := cfg.tokens
	encryptor := deps.encryptor

	// One sign-in limit, which holds the step-up password allowance as well, and
	// one mail limit for the namespaces served here. The storefront and the
	// tenant console sign in, check the passwords of, and mail the same accounts,
	// and one source may reach all three, so counters kept in this process when no
	// Redis is named have to be one set rather than one per namespace. The
	// policy is read as the least of the logins held here that may read it.
	policy := platformpolicy.NewResolver(dbmodels.New(pools.leastPrivileged()), platformpolicy.CacheTTL, logger)
	login := loginguard.NewShared(policy, tokens, logger)
	mail := mailguard.NewShared(policy, logger)
	// The read limit of a storefront's API and of every host's images, held
	// once so they share one client for Redis and one read of the policy. The
	// console's images are charged to it as well, so a process that serves
	// either site holds it, and one that serves neither dials nothing for it.
	var reads *readguard.Guard
	if pools.public != nil || pools.admin != nil {
		limiter := cfg.readLimiter
		if limiter == nil {
			limiter = ratelimit.NewFromEnv(logger)
		}
		reads = readguard.New(limiter, policy)
	}

	var served servedAPIs
	var drain []func(context.Context) error

	if pools.public != nil {
		// The search engine is read from the platform's settings on the
		// public pool, the one the search RPCs are answered on, so the public
		// API holds no other login to search. The row's password is sealed
		// under keys only this process holds. The searches themselves run on
		// the same pool when the engine is SQL.
		searcher := platformsearch.Searcher{
			Resolver: platformsearch.NewResolver(platformsearch.ResolverConfig{
				Queries: dbmodels.New(pools.public),
				Secrets: encryptor,
				Logger:  logger,
			}),
			SQL: sqlbackend.New(dbmodels.New(pools.public)),
		}
		// The object store the reader icons go to, and the readers' archives
		// are read back from, is read the way the admin API reads it, on the
		// pool the uploads are answered on.
		storageProvider := platformstorage.Provider{Resolver: platformstorage.New(platformstorage.Config{
			Queries: dbmodels.New(pools.public),
			Secrets: encryptor,
			Logger:  logger,
		}, platformstorage.NewStorage)}
		// The revalidate client is shared by the two namespaces whose writes
		// leave a cache entry stale.
		publicAPI, err := publicapi.New(pools.public, pools.publicReplica, dbmodels.New(pools.public), storageProvider, storageProvider, logger, encryptor, tokens, deps.revalidate, searcher, cfg.idTokens, cfg.payments, cfg.stores, login, mail, reads, cfg.disposableAllowed, cfg.imageProcessorURL, cfg.tenantURLScheme)
		if err != nil {
			return assembledServer{}, failed("failed to initialize public api handler", err)
		}
		served.public = publicAPI
	}

	// A console's service token is how it calls its API as itself, so each is
	// read only where that API is served.
	serviceTokens, err := newConsoleServiceTokens(logger, pools.admin != nil, pools.platform != nil)
	if err != nil {
		return assembledServer{}, failed("failed to read a console service token", err)
	}
	smtpTester := internalsmtp.NewClient()
	smtpTester.AllowedAddresses = cfg.smtpAllowed

	if pools.admin != nil {
		// The object store is read from the platform's settings on the admin
		// pool, the one the uploads are answered on, so this process starts
		// before an operator has saved one and an upload until then is
		// refused.
		storageProvider := platformstorage.Provider{Resolver: platformstorage.New(platformstorage.Config{
			Queries: dbmodels.New(pools.admin),
			Secrets: encryptor,
			Logger:  logger,
		}, platformstorage.NewStorage)}
		adminRecorder := auditlog.NewAsync(dbmodels.New(pools.admin), pools.admin, logger)
		adminAPI, err := adminapi.NewWithAsyncRecorder(pools.admin, dbmodels.New(pools.admin), storageProvider, logger, encryptor, smtpTester, tokens, deps.revalidate, adminRecorder, serviceTokens.web, cfg.payments, login, mail, cfg.disposableAllowed, cfg.idTokens, cfg.imageProcessorURL, cfg.tenantURLScheme)
		if err != nil {
			return assembledServer{}, failed("failed to initialize admin api handler", err)
		}
		served.admin = adminAPI
		drain = append(drain, adminRecorder.Shutdown)
	}

	if pools.platform != nil {
		if cfg.operatorPasskeys == nil {
			logger.Warn("operators cannot register or sign in with passkeys", "reason", cfg.operatorPasskeysOff)
		}
		platformRecorder := auditlog.NewAsync(dbmodels.New(pools.platform), nil, logger)
		served.platform = platformapi.NewWithAsyncRecorder(pools.platform, dbmodels.New(pools.platform), logger, encryptor, smtpTester, tokens, platformRecorder, serviceTokens.platform, login, mail, cfg.idTokens, cfg.operatorPasskeys)
		drain = append(drain, platformRecorder.Shutdown)
	}

	// A site whose role is not served is left empty, and its hosts are refused
	// rather than answered as the other site's login.
	if pools.public != nil || pools.admin != nil {
		if cfg.imageProcessorURL != "" {
			logger.Info("images are converted by the image processing service", "image_processor_url", cfg.imageProcessorURL)
		}
		var storefront, console imageserver.SiteDB
		if pools.public != nil {
			storefront = newImageSite(pools.public, pools.publicReplica, encryptor, logger)
		}
		if pools.admin != nil {
			console = newImageSite(pools.admin, nil, encryptor, logger)
		}
		served.images = imageserver.NewHandler(storefront, console, logger, tokens, reads, cfg.imageCacheTTL, cfg.imageProcessorURL, cfg.tenantURLScheme)
	}

	return assembledServer{
		handler: serverHandler(cfg.clientIPs, served, pools, logger),
		drain:   drain,
	}, nil
}

// serverHandler serves the Connect namespaces under /rpc and image delivery
// under /images. The edge forwards the images and publira.v1 with their
// prefixes kept, and the web apps dial every namespace on the same paths, so
// nothing is registered at the root and a procedure has the same path wherever
// it is called from. Every namespace served is answered on every host: the
// edge is what keeps the consoles' namespaces off the internet, and behind it
// each console RPC refuses a caller without an operator session or the web
// service token before any handler runs.
//
// Readiness names one check per pool: with up to three logins behind one
// listener, and a replica beside the first, a single "db" could not say which
// of them stopped answering. The client address of every request is determined
// before any handler runs, so the audit log and the per-client limits never
// read a context without one.
func serverHandler(clientIPs *clientip.Resolver, served servedAPIs, pools serverPools, logger *slog.Logger) http.Handler {
	mux := http.NewServeMux()
	checks := []health.Option{health.WithLogger(logger)}
	for _, pool := range []struct {
		name string
		db   *sql.DB
	}{
		{"db.public", pools.public},
		{"db.public.replica", pools.publicReplica},
		{"db.admin", pools.admin},
		{"db.platform", pools.platform},
	} {
		if pool.db != nil {
			checks = append(checks, health.WithDBNamed(pool.name, pool.db))
		}
	}
	health.Register(mux, checks...)
	api := http.NewServeMux()
	if served.public != nil {
		served.public.Register(api)
	}
	if served.admin != nil {
		served.admin.Register(api)
	}
	if served.platform != nil {
		served.platform.Register(api)
	}
	mux.Handle("/rpc/", http.StripPrefix("/rpc", api))
	if served.images != nil {
		served.images.Register(mux)
	}
	return clientIPs.Middleware(mux)
}

// serverPools is one pool per PostgreSQL login this process serves as, nil for
// a role it does not serve.
type serverPools struct {
	public *sql.DB
	// publicReplica is a hot standby signed in as publira_public, which the
	// storefront's catalog reads and images are answered on once it has caught
	// up. It is nil unless PUBLIRA_PUBLIC_DB_REPLICA_URL names one.
	publicReplica *sql.DB
	admin         *sql.DB
	platform      *sql.DB
}

// leastPrivileged is the pool of the least of the logins held: the platform
// policy is read as it, and every login may read the policy.
func (p serverPools) leastPrivileged() *sql.DB {
	switch {
	case p.public != nil:
		return p.public
	case p.admin != nil:
		return p.admin
	default:
		return p.platform
	}
}

// openServerPools opens the pool of each role served, closing the ones
// already open when a later one fails. The variable of a role not served is
// never read.
func openServerPools(roles serverRoles, open func(url string) (*sql.DB, error)) (serverPools, error) {
	var pools serverPools
	for _, login := range []struct {
		served   bool
		env      string
		fallback string
		pool     **sql.DB
	}{
		{roles.storefront, "PUBLIRA_PUBLIC_DB_URL", defaultPublicDBURL, &pools.public},
		{roles.admin, "PUBLIRA_ADMIN_DB_URL", defaultAdminDBURL, &pools.admin},
		{roles.platform, "PUBLIRA_PLATFORM_DB_URL", defaultPlatformDBURL, &pools.platform},
	} {
		if !login.served {
			continue
		}
		url, err := dbURLFromEnv(login.env, login.fallback)
		if err != nil {
			return serverPools{}, errors.Join(err, pools.close())
		}
		db, err := open(url)
		if err != nil {
			return serverPools{}, errors.Join(err, pools.close())
		}
		*login.pool = db
	}
	if pools.public != nil {
		replica, err := openReplicaPool(pools.public, publicDBReplicaURLEnv)
		if err != nil {
			return serverPools{}, errors.Join(err, pools.close())
		}
		pools.publicReplica = replica
	}
	return pools, nil
}

// openReplicaPool opens the replica the variable env names for primary's
// login, bounded like every other pool, and nil when env is unset. The replica
// has to sign in as primary's login: it is the same role on another server, and
// a URL naming another login would hand the reads that role's reach.
func openReplicaPool(primary *sql.DB, env string) (*sql.DB, error) {
	url, err := secretenv.Lookup(env)
	if err != nil {
		return nil, err
	}
	if url == "" {
		return nil, nil
	}
	replica, err := sqldb.Open(url)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", env, err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), sqldb.PingTimeout)
	defer cancel()
	if err := readreplica.CheckLogin(ctx, primary, replica); err != nil {
		_ = replica.Close()
		return nil, fmt.Errorf("%s: %w", env, err)
	}
	return replica, nil
}

func (p serverPools) close() error {
	var errs []error
	for _, db := range []*sql.DB{p.public, p.publicReplica, p.admin, p.platform} {
		if db != nil {
			errs = append(errs, db.Close())
		}
	}
	return errors.Join(errs...)
}

// newImageSite is how image delivery answers the site that pool's login
// belongs to: the host lookup, the tenant-scoped queries, and the object
// store's settings are all read on pool, so the site is answered without the
// other site's login. replica, when not nil, is a standby of pool's cluster
// signed in as the same login, and the rows of the images anyone may be shown
// are read there once it has caught up.
func newImageSite(pool, replica *sql.DB, secrets secretcrypto.SecretManager, logger *slog.Logger) imageserver.SiteDB {
	return imageserver.SiteDB{
		Pool:     pool,
		Resolver: dbmodels.New(pool),
		Tenants:  imageserver.NewDBTenantScopedFactory(pool, logger),
		Reads:    imageserver.NewReplicaTenantScopedFactory(readreplica.Pools{Primary: pool, Replica: replica, Logger: logger}),
		Objects:  newImageObjectStore(secrets, pool, logger),
	}
}

// newImageObjectStore reads every image from the store the platform's
// settings name, read on pool. Both site logins are granted that one platform
// table; the access key in it is sealed under keys only this process holds.
func newImageObjectStore(secrets secretcrypto.SecretManager, pool *sql.DB, logger *slog.Logger) imageserver.ObjectStore {
	resolver := platformstorage.New(platformstorage.Config{
		Queries: dbmodels.New(pool),
		Secrets: secrets,
		Logger:  logger,
	}, func(ctx context.Context, snapshot platformstorage.Snapshot) (imageserver.ObjectStore, error) {
		if snapshot.Settings.Backend == storagesettings.BackendGCS {
			store, err := gcs.New(ctx, snapshot.GCSConfig())
			if err != nil {
				return nil, err
			}
			return imageserver.NewGCSStore(store), nil
		}
		client, err := s3storage.NewClient(ctx, snapshot.S3Config())
		if err != nil {
			return nil, fmt.Errorf("initialize s3 client: %w", err)
		}
		return imageserver.NewS3Store(client, snapshot.Settings.Bucket), nil
	})
	return imageserver.ResolvingStore{Resolve: func(ctx context.Context) (imageserver.ObjectStore, string, error) {
		resolved, err := resolver.Resolve(ctx)
		return resolved.Value, resolved.Version, err
	}}
}
