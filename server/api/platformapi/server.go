package platformapi

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/csvexport"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/health"
	"github.com/publira/publira/server/internal/loginguard"
	"github.com/publira/publira/server/internal/mailevent"
	maileventproviders "github.com/publira/publira/server/internal/mailevent/providers"
	"github.com/publira/publira/server/internal/mailguard"
	"github.com/publira/publira/server/internal/platformpolicy"
	"github.com/publira/publira/server/internal/platformsearch"
	"github.com/publira/publira/server/internal/platformstorage"
	publiraplatformv1connect "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1/publiraplatformv1connect"
	"github.com/publira/publira/server/internal/rpcmiddleware"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/signin"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/storagesettings"
	"github.com/publira/publira/server/internal/tenantwebauthn"
	"github.com/publira/publira/server/internal/tracing"
)

// Querier is the set of database operations platformapi needs.
type Querier interface {
	dbmodels.Querier
}

type platformServer struct {
	queries   Querier
	db        *sql.DB
	recorder  auditlog.Recorder
	encryptor secretcrypto.SecretManager
	tester    internalsmtp.Tester
	tokens    *auth.TokenManager
	logger    *slog.Logger
	// serviceToken admits a web app to the reads in [serviceProcedures].
	serviceToken *auth.ServiceToken
	// storageTester exercises an object store configuration against the store
	// it addresses.
	storageTester storagesettings.Tester
	// searchProbe asks a search engine what it is. Nil is the production one,
	// which connects to the engine each test names.
	searchProbe platformsearch.Prober
	// mail bounds how much mail the console's own forms may cause.
	mail *mailguard.Guard
	// login bounds how often a password may be tried at sign-in.
	login *loginguard.Guard
	// idTokens checks the ID tokens operators sign in with.
	idTokens signin.TokenVerifier
	// passkeys is what the operators' passkeys are registered with and
	// asserted against. Nil is a server that was not told the address the
	// Platform Console is opened at, which refuses every one of them.
	passkeys *tenantwebauthn.RelyingParty
	// mailEvents are the providers the platform's mail event settings may name.
	mailEvents *mailevent.Registry
	// exportRows is the most entries one export reads: csvexport.MaxRows, or
	// fewer in a test that reaches the bound.
	exportRows int
}

// internalDBError keeps context cancellation and deadline errors as-is so
// Connect can map them to CodeCanceled / CodeDeadlineExceeded. Other DB
// failures are logged and replaced with a generic client-facing message so
// driver details never leave the server.
func (s *platformServer) internalDBError(ctx context.Context, msg string, err error, keyvals ...any) error {
	return s.internalError(ctx, msg, err, keyvals...)
}

// internalError is internalDBError for a failure the database reported no
// problem with — a stored value the server cannot make sense of, say. The
// caller sees the same generic message either way.
func (s *platformServer) internalError(ctx context.Context, msg string, err error, keyvals ...any) error {
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	args := make([]any, 0, len(keyvals)+2)
	args = append(args, keyvals...)
	args = append(args, "error", err)
	s.logger.ErrorContext(ctx, msg, args...)
	return connect.NewError(connect.CodeInternal, "internal server error")
}

type platformActor struct {
	UserID uuid.UUID
	Role   string
	Email  string
	// Service marks a call a web app made with its own credential rather than
	// on an operator's behalf. UserID, Role, and Email are zero for it.
	Service bool
}

type platformActorContextKey struct{}

func platformActorFromContext(ctx context.Context) (platformActor, bool) {
	actor, ok := ctx.Value(platformActorContextKey{}).(platformActor)
	return actor, ok
}

func (s *platformServer) queriesFor(_ context.Context) Querier {
	return s.queries
}

// ServiceName is the service.name this namespace's spans carry. The three
// namespaces share a process and keep their own name, so a trace UI can still
// tell the platform console's work from the public API's.
const ServiceName = "publira-platform-api-server"

// API is the platform console's namespace — PlatformTenantService,
// PlatformSetupService and the rest of publira.platform.v1 — ready to be
// mounted by [API.Register].
type API struct {
	server *platformServer
}

// New builds the platform console API over db, which must be the pool
// connected as publira_platform, whose membership in publira_rls_bypass lets it
// read past row-level security.
func New(db *sql.DB, queries Querier, logger *slog.Logger, encryptor secretcrypto.SecretManager, tester internalsmtp.Tester, tokens *auth.TokenManager) *API {
	api := newAPI(db, queries, logger, encryptor, tester, tokens, nil, nil, nil)
	api.server.shareLoginGuard()
	return api
}

// NewWithAsyncRecorder is New with an AsyncRecorder, and with the service
// token web-platform reads platform-level data with, which is not web-admin's;
// a nil one admits no web app.
//
// login and mail are the sign-in limit and the mail limit the process hands
// every namespace it serves, as publicapi.New describes; a nil one counts on
// its own. idTokens says where the ID tokens an operator signs in with are
// checked against, and passkeys what the operators' passkeys belong to, nil
// where the install has not said which address its Platform Console is opened
// at.
func NewWithAsyncRecorder(db *sql.DB, queries Querier, logger *slog.Logger, encryptor secretcrypto.SecretManager, tester internalsmtp.Tester, tokens *auth.TokenManager, recorder *auditlog.AsyncRecorder, serviceToken *auth.ServiceToken, login *loginguard.Guard, mail *mailguard.Guard, idTokens signin.VerifierConfig, passkeys *tenantwebauthn.RelyingParty) *API {
	api := newAPI(db, queries, logger, encryptor, tester, tokens, recorder, mail, nil)
	api.server.idTokens = signin.NewVerifier(idTokens)
	api.server.serviceToken = serviceToken
	api.server.passkeys = passkeys
	if login == nil {
		api.server.shareLoginGuard()
	} else {
		api.server.login = login
	}
	return api
}

// shareLoginGuard puts the sign-in limit on counters of this namespace's own
// over the ones the deployment shares, against the platform policy as db reads
// it. newAPI leaves it on in-process counters, so no test that signs in reaches
// the Redis the environment may name.
func (s *platformServer) shareLoginGuard() {
	s.login = loginguard.NewShared(platformpolicy.NewResolver(dbmodels.New(s.db), platformpolicy.CacheTTL, s.logger), s.tokens, s.logger)
}

// Register mounts the publira.platform.v1 services on mux. Whatever mux this
// is reached through answers the platform console's RPCs on whatever host a
// request names, and the edge forwards only publira.v1. Behind it, every one
// of them refuses a caller without an operator session or the platform service
// token before its handler runs, except the few that run before a session
// exists, which guard themselves.
func (a *API) Register(mux *http.ServeMux) {
	registerPlatformRoutes(mux, a.server)
}

func newAPI(db *sql.DB, queries Querier, logger *slog.Logger, encryptor secretcrypto.SecretManager, tester internalsmtp.Tester, tokens *auth.TokenManager, recorder auditlog.Recorder, mail *mailguard.Guard, storageTester storagesettings.Tester) *API {
	if logger == nil {
		logger = slog.Default()
	}
	if recorder == nil {
		recorder = auditlog.New(queries, logger)
	}
	// A nil guard is the production one: the platform policy's limits over the
	// counters the deployment shares.
	if mail == nil {
		mail = mailguard.NewShared(platformpolicy.NewResolver(dbmodels.New(db), platformpolicy.CacheTTL, logger), logger)
	}
	// A nil tester is the production one: it builds its client from the
	// settings each test states rather than from anything wired here.
	if storageTester == nil {
		storageTester = platformstorage.NewConnectionTester()
	}
	server := &platformServer{
		queries:       queries,
		db:            db,
		recorder:      recorder,
		encryptor:     encryptor,
		tester:        tester,
		tokens:        tokens,
		logger:        logger,
		mail:          mail,
		login:         loginguard.NewDefault(tokens),
		idTokens:      signin.NewVerifier(signin.VerifierConfig{}),
		storageTester: storageTester,
		mailEvents:    maileventproviders.Registry(),
		exportRows:    csvexport.MaxRows,
	}
	return &API{server: server}
}

// handlerFromServer is the namespace on a mux of its own, health probes
// included, as a process serving nothing else would mount it.
func handlerFromServer(server *platformServer) http.Handler {
	mux := http.NewServeMux()
	health.Register(mux, health.WithDB(server.db), health.WithLogger(server.logger))
	registerPlatformRoutes(mux, server)
	return mux
}

// exportDeadline is how long ExportAuditLogs may run. It reads at most
// csvexport.MaxRows entries, which one statement returns well within it.
const exportDeadline = 2 * time.Minute

// deadlines are how long each procedure of this namespace may run:
// rpcmiddleware.DefaultDeadline, or longer for the ones Longer names.
var deadlines = rpcmiddleware.Deadlines{Fallback: rpcmiddleware.DefaultDeadline, Longer: map[string]time.Duration{
	publiraplatformv1connect.PlatformAuditLogServiceExportAuditLogsProcedure: exportDeadline,
}}

func registerPlatformRoutes(mux *http.ServeMux, server *platformServer) {
	authInterceptor := func(next connect.ServerFunc) connect.ServerFunc {
		return func(ctx context.Context, spec connect.Spec, stream connect.ServerStream) error {
			access := platformProcedures[spec.Procedure]
			if access != platformAnyRole && access != platformWriteRole {
				return server.unclassifiedProcedureError(ctx, spec.Procedure)
			}
			headers := rpcmiddleware.RequestHeader(ctx)
			if actor, ok, err := server.serviceActor(headers, spec.Procedure); ok {
				if err != nil {
					return err
				}
				return next(context.WithValue(ctx, platformActorContextKey{}, actor), spec, stream)
			}
			user, role, claims, err := server.verifyPlatformSession(ctx, headers)
			if err != nil {
				return err
			}
			ctx = context.WithValue(ctx, platformActorContextKey{}, platformActor{UserID: user.ID, Role: role, Email: user.Email})
			if access == platformWriteRole {
				if err := ensurePlatformWriteRole(role); err != nil {
					return err
				}
			}
			if err := server.checkStepUp(spec.Procedure, role, claims, headers); err != nil {
				return err
			}
			return next(ctx, spec, stream)
		}
	}

	traced := slices.Concat(tracing.ConnectServerInterceptors(ServiceName), []connect.ServerInterceptor{
		deadlines.Interceptor(),
	})
	// Nothing in this namespace carries an upload, and no mail event provider
	// posts more than 1 MB, so every procedure reads at most
	// rpcmiddleware.DefaultReadMaxBytes.
	limits := rpcmiddleware.ReadLimits(nil)

	services := connect.NewServer(slices.Concat(traced, []connect.ServerInterceptor{authInterceptor})...)
	publiraplatformv1connect.RegisterPlatformTenantServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformEmailSettingsServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformMailEventSettingsServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformSettingsServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformSignInSettingsServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformStorageSettingsServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformSearchSettingsServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformWebPushSettingsServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformPolicyServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformOperatorServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformNotificationServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformUserServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformDashboardServiceHandler(services, server)
	publiraplatformv1connect.RegisterPlatformAuditLogServiceHandler(services, server)
	connecthttp.Mount(deadlines.Mux(mux), services, limits...)

	// Signing in, the first-run setup, and the mail provider's webhook, which
	// the provider's own credential verifies, are served without a session, and
	// the RPCs beside them that act on the signed-in operator's own account
	// authenticate it themselves. Only the procedures [platformProcedures]
	// names platformOpen are let through. Creating the first operator is the
	// one of them that hands out the platform, so it is refused without the
	// platform service token, which the Platform Console's setup screen sends from
	// its server: on an install whose operator has not been created yet, or
	// that runs no Platform Console at all, anyone who reaches this process,
	// through an edge that forwards more than the public API or around it,
	// would otherwise claim the platform.
	openInterceptor := func(next connect.ServerFunc) connect.ServerFunc {
		return func(ctx context.Context, spec connect.Spec, stream connect.ServerStream) error {
			if platformProcedures[spec.Procedure] != platformOpen {
				return server.unclassifiedProcedureError(ctx, spec.Procedure)
			}
			return next(ctx, spec, stream)
		}
	}
	open := connect.NewServer(slices.Concat(traced, []connect.ServerInterceptor{openInterceptor, server.requireServiceTokenForInitialSetup})...)
	publiraplatformv1connect.RegisterPlatformAuthServiceHandler(open, server)
	publiraplatformv1connect.RegisterPlatformSetupServiceHandler(open, server)
	publiraplatformv1connect.RegisterPlatformMailEventWebhookServiceHandler(open, server)
	connecthttp.Mount(deadlines.Mux(mux), open, limits...)
}
