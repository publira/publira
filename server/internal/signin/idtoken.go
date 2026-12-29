package signin

import (
	"context"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	// AppleIssuer and GoogleIssuer are the iss of the ID tokens each provider
	// issues. Google also issues tokens without the scheme.
	AppleIssuer  = "https://appleid.apple.com"
	GoogleIssuer = "https://accounts.google.com"
	// MicrosoftIssuerTemplate is the iss of a Microsoft ID token once
	// microsoftTenantPlaceholder is replaced with the token's tid. The keys
	// Microsoft publishes for every directory name it as their issuer as it is.
	MicrosoftIssuerTemplate    = "https://login.microsoftonline.com/" + microsoftTenantPlaceholder + "/v2.0"
	microsoftTenantPlaceholder = "{tenantid}"

	appleKeysURL  = "https://appleid.apple.com/auth/keys"
	googleKeysURL = "https://www.googleapis.com/oauth2/v3/certs"
	// microsoftKeysURL holds the keys of organizations' directories and of
	// personal accounts alike.
	microsoftKeysURL = "https://login.microsoftonline.com/common/discovery/v2.0/keys"

	// keysLifetime is how long a fetched key set answers before it is fetched
	// again. The providers rotate keys over days and publish the next one
	// ahead of using it.
	keysLifetime = time.Hour
	// keysRefetchInterval bounds how often the set is fetched, counted from
	// the last attempt whether or not it succeeded, so neither a stream of
	// forged key IDs nor a failing endpoint turns into a stream of requests
	// to the provider.
	keysRefetchInterval = time.Minute
	clockLeeway         = time.Minute
	fetchTimeout        = 10 * time.Second
	// keysMaxBytes bounds the key set read, as Apple's token responses are.
	// Each provider publishes a handful of keys of a few hundred bytes.
	keysMaxBytes = 1 << 20
)

// hashedNoncePattern is what [HashNonce] answers.
var hashedNoncePattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

var googleIssuers = []string{GoogleIssuer, "accounts.google.com"}

var (
	// ErrInvalidToken reports a token that is not one the provider issued to
	// the tenant for this sign-in: a bad signature, an issuer, audience, or
	// expiry that does not fit, or a nonce that is not the one given.
	ErrInvalidToken = errors.New("the ID token is not valid")
	// ErrKeysUnavailable reports a provider whose key set could not be read,
	// which a later attempt may not meet.
	ErrKeysUnavailable = errors.New("the provider's signing keys are unavailable")
	ErrUnknownProvider = errors.New("unknown sign-in provider")
)

// Claims are what a verified ID token says about the account.
type Claims struct {
	// Subject is the provider's stable id for the account: sub, and for
	// Microsoft the tid and oid joined by a colon.
	Subject  string
	Audience string
	// DirectoryID is the tid of a Microsoft token, and empty for the other
	// providers.
	DirectoryID string
	// Nonce is the token's own nonce claim, the same however the client
	// presented the nonce to [Verifier.Verify].
	Nonce string
	Email string
	// EmailVerified reports whether the provider vouches for Email.
	EmailVerified bool
	Name          string
	// AcceptedUntil is when the verifier stops accepting the token: its expiry
	// plus the clock leeway. A spent nonce is kept until then.
	AcceptedUntil time.Time
}

// SpentNonceHashes are the values the token's nonce is recorded as once it is
// spent; a token is refused when any of them is recorded already. A client may
// send the nonce the token carries or the one that is the hash of, so they are
// read from the token, where both are one nonce. The site's API up to v0.10.1
// records and looks up only the form it was sent, and either form is one of
// these.
func (c Claims) SpentNonceHashes() []string {
	hashes := []string{HashNonce(c.Nonce)}
	if hashedNoncePattern.MatchString(c.Nonce) {
		hashes = append(hashes, c.Nonce)
	}
	return hashes
}

// AccountName is the name for an account of address the token opens: the one it
// carries, cut to maxRunes, or else the local part of address.
func (c Claims) AccountName(address string, maxRunes int) string {
	name := c.Name
	if name == "" {
		name, _, _ = strings.Cut(address, "@")
	}
	if runes := []rune(name); len(runes) > maxRunes {
		name = string(runes[:maxRunes])
	}
	return name
}

// VerifierConfig builds a [Verifier]. The zero value reads the keys the
// providers publish.
type VerifierConfig struct {
	// The key set URLs replace the providers' own, which is how the tests
	// serve their own keys.
	AppleKeysURL     string
	GoogleKeysURL    string
	MicrosoftKeysURL string
	HTTPClient       *http.Client
	Now              func() time.Time
}

// VerifierConfigFromEnv reads PUBLIRA_SIGN_IN_APPLE_KEYS_URL,
// PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL, and PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL,
// which point at a key set a test stack signs its own tokens with. An unset
// variable keeps the provider's.
func VerifierConfigFromEnv() (VerifierConfig, error) {
	apple, err := keysURLFromEnv("PUBLIRA_SIGN_IN_APPLE_KEYS_URL")
	if err != nil {
		return VerifierConfig{}, err
	}
	google, err := keysURLFromEnv("PUBLIRA_SIGN_IN_GOOGLE_KEYS_URL")
	if err != nil {
		return VerifierConfig{}, err
	}
	microsoft, err := keysURLFromEnv("PUBLIRA_SIGN_IN_MICROSOFT_KEYS_URL")
	if err != nil {
		return VerifierConfig{}, err
	}
	return VerifierConfig{AppleKeysURL: apple, GoogleKeysURL: google, MicrosoftKeysURL: microsoft}, nil
}

func keysURLFromEnv(name string) (string, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return "", nil
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", fmt.Errorf("%s must be an absolute http or https URL", name)
	}
	return raw, nil
}

// Verifier checks ID tokens against the keys their provider publishes.
type Verifier struct {
	sets map[string]*keySet
	now  func() time.Time
}

func NewVerifier(cfg VerifierConfig) *Verifier {
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{Timeout: fetchTimeout}
	}
	now := cfg.Now
	if now == nil {
		now = time.Now
	}
	return &Verifier{
		sets: map[string]*keySet{
			ProviderApple:     {url: stringOr(cfg.AppleKeysURL, appleKeysURL), http: httpClient, now: now},
			ProviderGoogle:    {url: stringOr(cfg.GoogleKeysURL, googleKeysURL), http: httpClient, now: now},
			ProviderMicrosoft: {url: stringOr(cfg.MicrosoftKeysURL, microsoftKeysURL), http: httpClient, now: now},
		},
		now: now,
	}
}

// Verify checks that rawToken is an ID token provider issued to one of
// audiences for the sign-in nonce stands for, and answers what it says.
func (v *Verifier) Verify(ctx context.Context, provider, rawToken string, audiences []string, nonce string) (Claims, error) {
	set, ok := v.sets[provider]
	if !ok {
		return Claims{}, ErrUnknownProvider
	}
	if len(audiences) == 0 || strings.TrimSpace(nonce) == "" {
		return Claims{}, ErrInvalidToken
	}

	var claims idTokenClaims
	var keyIssuer string
	var keysErr error
	_, err := jwt.ParseWithClaims(rawToken, &claims, func(token *jwt.Token) (any, error) {
		kid, _ := token.Header["kid"].(string)
		key, err := set.key(ctx, kid)
		if err != nil {
			keysErr = err
			return nil, err
		}
		keyIssuer = key.issuer
		return key.public, nil
	},
		jwt.WithValidMethods([]string{jwt.SigningMethodRS256.Alg()}),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
		jwt.WithLeeway(clockLeeway),
		jwt.WithTimeFunc(v.now),
	)
	if errors.Is(keysErr, ErrKeysUnavailable) {
		return Claims{}, keysErr
	}
	if err != nil {
		return Claims{}, fmt.Errorf("%w: %w", ErrInvalidToken, err)
	}

	account, err := claims.account(provider, keyIssuer)
	if err != nil {
		return Claims{}, err
	}
	audience := ""
	for _, aud := range claims.Audience {
		if slices.Contains(audiences, aud) {
			audience = aud
			break
		}
	}
	if audience == "" {
		return Claims{}, fmt.Errorf("%w: audience %v", ErrInvalidToken, []string(claims.Audience))
	}
	if !nonceMatches(claims.Nonce, nonce) {
		return Claims{}, fmt.Errorf("%w: nonce", ErrInvalidToken)
	}
	return Claims{
		Subject:       account.subject,
		Audience:      audience,
		DirectoryID:   account.directoryID,
		Nonce:         claims.Nonce,
		Email:         strings.TrimSpace(claims.Email),
		EmailVerified: account.emailVerified,
		Name:          strings.TrimSpace(claims.Name),
		AcceptedUntil: claims.ExpiresAt.Add(clockLeeway),
	}, nil
}

// tokenAccount is the account a token names, read the way its provider names
// one.
type tokenAccount struct {
	subject       string
	directoryID   string
	emailVerified bool
}

// account checks that provider issued the token and reads whose it is.
// keyIssuer is the issuer the key that signed it is published for, which only
// Microsoft states.
func (c idTokenClaims) account(provider, keyIssuer string) (tokenAccount, error) {
	if provider == ProviderMicrosoft {
		return c.microsoftAccount(keyIssuer)
	}
	issuers := googleIssuers
	if provider == ProviderApple {
		issuers = []string{AppleIssuer}
	}
	if !slices.Contains(issuers, c.Issuer) {
		return tokenAccount{}, fmt.Errorf("%w: issuer %q", ErrInvalidToken, c.Issuer)
	}
	if strings.TrimSpace(c.Subject) == "" {
		return tokenAccount{}, fmt.Errorf("%w: no subject", ErrInvalidToken)
	}
	return tokenAccount{subject: c.Subject, emailVerified: bool(c.EmailVerified)}, nil
}

// microsoftAccount reads a token of any Microsoft directory. The directory is
// the token's own claim, so its issuer has to be that directory's, and the key
// that signed it has to be published for that issuer: some keys are for one
// directory alone. The account is the tid and oid rather than the sub, which
// is another one for each app registration.
func (c idTokenClaims) microsoftAccount(keyIssuer string) (tokenAccount, error) {
	tenantID, objectID := strings.ToLower(c.TenantID), strings.ToLower(c.ObjectID)
	if !uuidPattern.MatchString(tenantID) || !uuidPattern.MatchString(objectID) {
		return tokenAccount{}, fmt.Errorf("%w: tid %q and oid %q", ErrInvalidToken, c.TenantID, c.ObjectID)
	}
	if c.Issuer != strings.ReplaceAll(MicrosoftIssuerTemplate, microsoftTenantPlaceholder, c.TenantID) {
		return tokenAccount{}, fmt.Errorf("%w: issuer %q for tid %q", ErrInvalidToken, c.Issuer, c.TenantID)
	}
	if strings.ReplaceAll(keyIssuer, microsoftTenantPlaceholder, c.TenantID) != c.Issuer {
		return tokenAccount{}, fmt.Errorf("%w: issuer %q signed with a key of %q", ErrInvalidToken, c.Issuer, keyIssuer)
	}
	return tokenAccount{
		subject:       tenantID + ":" + objectID,
		directoryID:   tenantID,
		emailVerified: bool(c.EmailDomainOwnerVerified),
	}, nil
}

// HashNonce is how a spent nonce is recorded.
func HashNonce(nonce string) string {
	sum := sha256.Sum256([]byte(nonce))
	return hex.EncodeToString(sum[:])
}

// nonceMatches accepts the nonce as the client generated it, and its SHA-256
// in hex, which is what an iOS app hands Apple so that the raw value never
// leaves the device before the server sees it.
func nonceMatches(claimed, nonce string) bool {
	if claimed == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(claimed), []byte(nonce)) == 1 ||
		subtle.ConstantTimeCompare([]byte(claimed), []byte(HashNonce(nonce))) == 1
}

type idTokenClaims struct {
	jwt.RegisteredClaims
	Nonce         string       `json:"nonce"`
	Email         string       `json:"email"`
	EmailVerified flexibleBool `json:"email_verified"`
	Name          string       `json:"name"`
	// TenantID, ObjectID, and EmailDomainOwnerVerified are Microsoft's. The
	// last is the only claim that says Microsoft vouches for the email: a
	// directory's administrator can write any address into an account.
	TenantID                 string       `json:"tid"`
	ObjectID                 string       `json:"oid"`
	EmailDomainOwnerVerified flexibleBool `json:"xms_edov"`
}

// flexibleBool reads a claim Google sends as a boolean and Apple as the string
// "true" or "false". Microsoft documents xms_edov as a boolean, and "1" and 1
// are read as true as well.
type flexibleBool bool

func (b *flexibleBool) UnmarshalJSON(data []byte) error {
	var value any
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	switch v := value.(type) {
	case bool:
		*b = flexibleBool(v)
	case string:
		*b = flexibleBool(v == "true" || v == "1")
	case float64:
		*b = flexibleBool(v == 1)
	default:
		*b = false
	}
	return nil
}

// keySet is a provider's published keys, fetched on first use and again when
// they grow old or a token names a key they do not hold.
type keySet struct {
	url  string
	http *http.Client
	now  func() time.Time

	mu        sync.Mutex
	keys      map[string]*signingKey
	fetchedAt time.Time
	// attemptedAt is when the last fetch started, whether or not it
	// succeeded, so that an endpoint that keeps failing is still asked at
	// most once per keysRefetchInterval.
	attemptedAt time.Time
	// lastErr is why the last fetch failed, nil once one succeeds.
	lastErr  error
	inFlight *keyFetch
}

// signingKey is a published key with the issuer it is published for, empty
// where the provider states none.
type signingKey struct {
	public *rsa.PublicKey
	issuer string
}

// keyFetch is a fetch of the key set that every caller needing its result
// waits for, instead of each making a request of its own.
type keyFetch struct {
	done chan struct{}
	err  error
}

func (s *keySet) key(ctx context.Context, kid string) (*signingKey, error) {
	s.mu.Lock()
	now := s.now()
	key, known := s.keys[kid]
	fresh := s.keys != nil && now.Sub(s.fetchedAt) <= keysLifetime
	if known && fresh {
		s.mu.Unlock()
		return key, nil
	}
	flight := s.inFlight
	if flight == nil {
		if now.Sub(s.attemptedAt) <= keysRefetchInterval {
			lastErr := s.lastErr
			s.mu.Unlock()
			return keyOrError(kid, key, known, lastErr)
		}
		flight = &keyFetch{done: make(chan struct{})}
		s.inFlight, s.attemptedAt = flight, now
		// The fetch outlives the caller that started it, since others wait
		// for it too; the timeout bounds it instead.
		fetchCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), fetchTimeout)
		go func() {
			defer cancel()
			s.refresh(fetchCtx, flight)
		}()
	}
	s.mu.Unlock()

	// Keys that have only grown old still verify what they signed, so the
	// tokens they signed do not wait for their replacement.
	if known {
		return key, nil
	}
	select {
	case <-flight.done:
	case <-ctx.Done():
		return nil, fmt.Errorf("%w: %w", ErrKeysUnavailable, ctx.Err())
	}
	s.mu.Lock()
	key, known = s.keys[kid]
	s.mu.Unlock()
	return keyOrError(kid, key, known, flight.err)
}

func keyOrError(kid string, key *signingKey, known bool, fetchErr error) (*signingKey, error) {
	if known {
		return key, nil
	}
	if fetchErr != nil {
		return nil, fetchErr
	}
	return nil, fmt.Errorf("no signing key %q", kid)
}

func (s *keySet) refresh(ctx context.Context, flight *keyFetch) {
	keys, err := s.fetch(ctx)
	s.mu.Lock()
	defer s.mu.Unlock()
	if err == nil {
		s.keys, s.fetchedAt = keys, s.now()
	}
	s.lastErr, flight.err, s.inFlight = err, err, nil
	close(flight.done)
}

func (s *keySet) fetch(ctx context.Context) (map[string]*signingKey, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.url, nil)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrKeysUnavailable, err)
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrKeysUnavailable, err)
	}
	defer resp.Body.Close() //nolint:errcheck
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: status %d", ErrKeysUnavailable, resp.StatusCode)
	}
	var body struct {
		Keys []struct {
			Kty    string `json:"kty"`
			Kid    string `json:"kid"`
			N      string `json:"n"`
			E      string `json:"e"`
			Issuer string `json:"issuer"`
		} `json:"keys"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, keysMaxBytes)).Decode(&body); err != nil {
		return nil, fmt.Errorf("%w: %w", ErrKeysUnavailable, err)
	}
	keys := make(map[string]*signingKey, len(body.Keys))
	for _, jwk := range body.Keys {
		if jwk.Kty != "RSA" {
			continue
		}
		n, errN := base64.RawURLEncoding.DecodeString(jwk.N)
		e, errE := base64.RawURLEncoding.DecodeString(jwk.E)
		if errN != nil || errE != nil || len(e) == 0 || len(e) > 4 {
			continue
		}
		keys[jwk.Kid] = &signingKey{
			public: &rsa.PublicKey{
				N: new(big.Int).SetBytes(n),
				E: int(new(big.Int).SetBytes(e).Int64()),
			},
			issuer: jwk.Issuer,
		}
	}
	if len(keys) == 0 {
		return nil, fmt.Errorf("%w: the key set holds no RSA key", ErrKeysUnavailable)
	}
	return keys, nil
}

func stringOr(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}
