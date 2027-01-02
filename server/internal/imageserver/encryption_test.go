package imageserver

import (
	"bytes"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// pageEncryption is what the server and every client that reads [aesEncryption] are
// tested against.
type pageEncryption struct {
	Algorithm, Token, Subject, KeyID string
	Body, EncryptedBody              string
	Puzzle, EncryptedPuzzle          string
}

func readPageEncryption(t *testing.T) pageEncryption {
	t.Helper()
	data, err := os.ReadFile("testdata/page-encryption.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture pageEncryption
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	return fixture
}

func TestAPageIsEncryptedAsTheFixtureSays(t *testing.T) {
	t.Parallel()

	fixture := readPageEncryption(t)
	body, err := hex.DecodeString(fixture.Body)
	if err != nil {
		t.Fatal(err)
	}
	cipher := imageCipher{rawToken: fixture.Token, subject: fixture.Subject, aes: true}
	if got := cipher.algorithm(); got != fixture.Algorithm {
		t.Errorf("algorithm = %q, want %q", got, fixture.Algorithm)
	}
	encrypted, err := cipher.encryptImage(body, fixture.KeyID)
	if got := hex.EncodeToString(encrypted); err != nil || got != fixture.EncryptedBody {
		t.Errorf("body = %s, error = %v, want %s", got, err, fixture.EncryptedBody)
	}
	puzzle, err := cipher.encryptPuzzle(fixture.Puzzle, fixture.KeyID)
	if err != nil || puzzle != fixture.EncryptedPuzzle {
		t.Errorf("puzzle = %q, error = %v, want %q", puzzle, err, fixture.EncryptedPuzzle)
	}
}

// A client of an earlier release, an installed app included, reads this algorithm
// alone.
func TestTheEarlierAlgorithmEncryptsAsItDid(t *testing.T) {
	t.Parallel()

	fixture := readPageEncryption(t)
	body, err := hex.DecodeString(fixture.Body)
	if err != nil {
		t.Fatal(err)
	}
	cipher := imageCipher{rawToken: fixture.Token, subject: fixture.Subject}
	const want = "7605d9112908e740f682a480cf3ab9502d8cbf4eb8b47bed694d88db52d1b4c89dfc4cb828052c71"
	encrypted, err := cipher.encryptImage(body, fixture.KeyID)
	if got := hex.EncodeToString(encrypted); err != nil || got != want {
		t.Errorf("body = %s, error = %v, want %s", got, err, want)
	}
	if got := cipher.algorithm(); got != "xor-hmac-sha256-v1" {
		t.Errorf("algorithm = %q", got)
	}
}

func TestAPageIsEncryptedWithWhatItsClientAsksFor(t *testing.T) {
	tenantID, mediaID := uuid.New(), uuid.New()
	episodeID, userID := uuid.New(), uuid.New()
	tokens := auth.NewTokenManager([]byte(testMediaJWTSecret))

	free := stubTenantQueries{
		public: dbmodels.GetEpisodeImagePublicAccessByIDForTenantRow{
			ID: mediaID, EpisodeID: episodeID, ObjectKey: processedKey, ContentType: formatJPEG, IsPublished: true, HasPublicAccess: true,
		},
		userErr: sql.ErrNoRows,
	}
	freeToken, _, err := tokens.IssueFreeEpisodeMediaToken(tenantID.String(), episodeID.String(), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	purchased := paidEpisodeQueries(mediaID, episodeID, userID, 1)
	purchased.userAccess.ObjectKey = processedKey
	purchasedToken, _, err := tokens.IssueMediaToken(purchased.user.PublicID, tenantID.String(), episodeID.String(), 1, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	staff := unpublishedPaidEpisodeQueries(mediaID, episodeID, userID, 1, tenantID, []string{auth.RoleTenantAdmin})
	staff.adminImage.ObjectKey = processedKey
	staffToken, _, err := tokens.IssueAdminMediaToken("admin-public-id", tenantID.String(), episodeID.String(), 1, time.Now())
	if err != nil {
		t.Fatal(err)
	}

	const private = "private, max-age=60"
	for _, tc := range []struct {
		name         string
		queries      stubTenantQueries
		resolver     stubResolver
		token        string
		subject      string
		cacheControl string
	}{
		{"free", free, stubResolver{}, freeToken, auth.FreeEpisodeMediaSubject, publicImageCacheControl},
		{"free on the image host", free, stubResolver{images: true}, freeToken, auth.FreeEpisodeMediaSubject, publicImageCacheControl},
		{"purchased", purchased, stubResolver{}, purchasedToken, purchased.user.PublicID, private},
		{"purchased on the image host", purchased, stubResolver{images: true}, purchasedToken, purchased.user.PublicID, private},
		// Nothing on a console host is encrypted, whatever the query says.
		{"in the console", staff, stubResolver{console: true}, staffToken, "", private},
	} {
		for _, shuffled := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/shuffled=%v", tc.name, shuffled), func(t *testing.T) {
				processor := puzzling(answeredPuzzle())
				store := &countingStore{objects: map[string]storedObject{processedKey: {data: testJPEG(), contentType: formatJPEG}}}
				resolver, queries := tc.resolver, tc.queries
				resolver.tenant = dbmodels.Tenant{ID: tenantID, Domain: "example.test", Timezone: "UTC"}
				queries.shuffled = shuffled
				srv := newTestServerWithProcessor(t, resolver, stubFactory{q: queries}, store, nil, processor.start(t))

				wantBody, wantPuzzle := "rendition", ""
				q := url.Values{"t": {tc.token}, "w": {"400"}}
				if shuffled {
					wantBody, wantPuzzle = "atlas", "v1;w=40;h=20;tile=16;bleed=8;columns=3;slots=1,2,3,4,5,0"
					q.Set("puzzle", "1")
				}
				keyID := ""
				for i, asked := range []struct {
					query, algorithm string
				}{
					{"", "xor-hmac-sha256-v1"},
					{"&aes=1", "aes-256-ctr-v1"},
					{"&aes=", "xor-hmac-sha256-v1"},
					{"&aes=0", "xor-hmac-sha256-v1"},
					{"&aes=2", "xor-hmac-sha256-v1"},
					{"&aes=true", "xor-hmac-sha256-v1"},
				} {
					rec := getImageAccepting(srv, "/images/episodes/"+mediaID.String()+"?"+q.Encode()+asked.query, browserAccept)
					header := rec.Header()
					if rec.Code != 200 {
						t.Fatalf("%q: status = %d, body = %q", asked.query, rec.Code, rec.Body.String())
					}
					if got := header.Get("Cache-Control"); got != tc.cacheControl {
						t.Errorf("%q: Cache-Control = %q, want %q", asked.query, got, tc.cacheControl)
					}
					wantStatus := "hit"
					if i == 0 {
						wantStatus, keyID = "miss", header.Get(imageKeyIDHeader)
					}
					if got := header.Get(imageCacheHeader); got != wantStatus {
						t.Errorf("%q: %s = %q, want %q", asked.query, imageCacheHeader, got, wantStatus)
					}
					if got := header.Get(imageKeyIDHeader); got != keyID {
						t.Errorf("%q: %s = %q, want %q", asked.query, imageKeyIDHeader, got, keyID)
					}

					body, puzzle := rec.Body.Bytes(), header.Get(imagePuzzleHeader)
					if tc.subject == "" {
						asked.algorithm = ""
					} else {
						cipher := &imageCipher{rawToken: tc.token, subject: tc.subject, aes: asked.algorithm == "aes-256-ctr-v1"}
						if body, err = cipher.encryptImage(body, keyID); err != nil {
							t.Fatal(err)
						}
						puzzle = decryptPuzzle(t, cipher, puzzle, keyID)
					}
					if got := header.Get(imageEncryptionHeader); got != asked.algorithm {
						t.Errorf("%q: %s = %q, want %q", asked.query, imageEncryptionHeader, got, asked.algorithm)
					}
					if string(body) != wantBody || puzzle != wantPuzzle {
						t.Errorf("%q: the page is %q with the puzzle %q, want %q with %q", asked.query, body, puzzle, wantBody, wantPuzzle)
					}
				}
			})
		}
	}
}

func TestImageCipherXORRoundTrip(t *testing.T) {
	t.Parallel()

	plain := bytes.Repeat([]byte("converted-webp-payload"), 8)
	cipher := imageCipher{rawToken: "header.payload.signature", subject: "reader-public-id"}
	encrypted, err := cipher.xor(plain, "rendition-cache-key")
	if err != nil {
		t.Fatalf("xor encrypt: %v", err)
	}
	if bytes.Equal(encrypted, plain) {
		t.Fatal("encrypted bytes equal plaintext")
	}
	decrypted, err := cipher.xor(encrypted, "rendition-cache-key")
	if err != nil {
		t.Fatalf("xor decrypt: %v", err)
	}
	if !bytes.Equal(decrypted, plain) {
		t.Fatal("decrypted bytes differ from plaintext")
	}
}

func TestImageCipherSeparatesUsersAndRenditions(t *testing.T) {
	t.Parallel()

	plain := []byte("converted-image")
	first, err := (imageCipher{rawToken: "first-token", subject: "reader-a"}).xor(plain, "key-a")
	if err != nil {
		t.Fatalf("first xor: %v", err)
	}
	second, err := (imageCipher{rawToken: "second-token", subject: "reader-b"}).xor(plain, "key-a")
	if err != nil {
		t.Fatalf("second xor: %v", err)
	}
	if bytes.Equal(first, second) {
		t.Fatal("different credentials produced identical ciphertext")
	}
	otherRendition, err := (imageCipher{rawToken: "first-token", subject: "reader-a"}).xor(plain, "key-b")
	if err != nil {
		t.Fatalf("other rendition xor: %v", err)
	}
	if bytes.Equal(first, otherRendition) {
		t.Fatal("different renditions produced identical ciphertext")
	}
}

func TestImageCipherRejectsMissingMaterial(t *testing.T) {
	t.Parallel()

	_, err := (imageCipher{rawToken: "token"}).xor([]byte("image"), "key")
	if !errors.Is(err, errInvalidImageCipherMaterial) {
		t.Fatalf("missing subject error = %v, want %v", err, errInvalidImageCipherMaterial)
	}
}
