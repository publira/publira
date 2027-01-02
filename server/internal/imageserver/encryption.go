package imageserver

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"net/http"
)

// The values of [imageEncryptionHeader].
const (
	xorEncryption = "xor-hmac-sha256-v1"
	aesEncryption = "aes-256-ctr-v1"
)

// aesParam is the query parameter by which a client says that it reads
// [aesEncryption], with the value 1. It is in the URL rather than in a header
// because every shared cache keys on the URL, and because a header of its own
// would make a request to an image host need a CORS preflight.
const aesParam = "aes"

const (
	imageEncryptionDomain = "publira:image:xor-hmac-sha256:v1\x00"
	// puzzleEncryptionDomain keeps the key of the puzzle apart from that of the
	// image. The stream depends on the key alone and the text of a puzzle is easy to
	// guess, so under one key it would give away the stream over the image's start.
	puzzleEncryptionDomain = "publira:image-puzzle:xor-hmac-sha256:v1\x00"

	aesImageKeyDomain      = "publira:image:aes-256-ctr:v1\x00"
	aesImageCounterDomain  = "publira:image-counter:aes-256-ctr:v1\x00"
	aesPuzzleKeyDomain     = "publira:image-puzzle:aes-256-ctr:v1\x00"
	aesPuzzleCounterDomain = "publira:image-puzzle-counter:aes-256-ctr:v1\x00"
)

var errInvalidImageCipherMaterial = errors.New("invalid image cipher material")

// imageCipher encrypts an already-converted rendition immediately before it
// leaves the image server. Its key is deliberately derived from the short-lived
// JWT the viewer already has, rather than from a server-only secret: the
// canvas viewer can reproduce the stream to decode the response. This hides
// image signatures from passive image extraction, but is not DRM; a reader who
// can view a page can also recover its decoded pixels.
type imageCipher struct {
	rawToken string
	subject  string
	// aes encrypts with [aesEncryption] rather than [xorEncryption].
	aes bool
}

// asksForAES reports whether the client of r says that it reads [aesEncryption].
// Any other value is answered as a request without the parameter is, rather than
// refused, as a server that does not know the parameter answers it.
func asksForAES(r *http.Request) bool {
	return r.URL.Query().Get(aesParam) == "1"
}

// algorithm is the value of [imageEncryptionHeader] for what c encrypts.
func (c imageCipher) algorithm() string {
	if c.aes {
		return aesEncryption
	}
	return xorEncryption
}

// encryptImage encrypts an image with the algorithm of c.
func (c imageCipher) encryptImage(data []byte, keyID string) ([]byte, error) {
	if c.aes {
		return c.aesWithin(aesImageKeyDomain, aesImageCounterDomain, data, keyID)
	}
	return c.xor(data, keyID)
}

// xor encrypts an image, and decrypts one that is encrypted.
func (c imageCipher) xor(data []byte, keyID string) ([]byte, error) {
	return c.xorWithin(imageEncryptionDomain, data, keyID)
}

// encryptPuzzle encrypts the value of [imagePuzzleHeader] that comes with the image
// of keyID, as unpadded base64url, since a header takes no arbitrary bytes.
func (c imageCipher) encryptPuzzle(puzzle, keyID string) (string, error) {
	var encrypted []byte
	var err error
	if c.aes {
		encrypted, err = c.aesWithin(aesPuzzleKeyDomain, aesPuzzleCounterDomain, []byte(puzzle), keyID)
	} else {
		encrypted, err = c.xorWithin(puzzleEncryptionDomain, []byte(puzzle), keyID)
	}
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(encrypted), nil
}

func (c imageCipher) xorWithin(domain string, data []byte, keyID string) ([]byte, error) {
	key, err := c.derive(domain, keyID)
	if err != nil {
		return nil, err
	}

	out := make([]byte, len(data))
	var counter uint64
	for offset := 0; offset < len(data); {
		blockMAC := hmac.New(sha256.New, key)
		var blockCounter [8]byte
		binary.BigEndian.PutUint64(blockCounter[:], counter)
		_, _ = blockMAC.Write(blockCounter[:])
		stream := blockMAC.Sum(nil)
		for i := 0; i < len(stream) && offset < len(data); i++ {
			out[offset] = data[offset] ^ stream[i]
			offset++
		}
		counter++
	}
	return out, nil
}

// aesWithin encrypts data with AES-256 in CTR mode, and decrypts data that is
// encrypted. The whole initial block is the counter, which is big-endian.
func (c imageCipher) aesWithin(keyDomain, counterDomain string, data []byte, keyID string) ([]byte, error) {
	key, err := c.derive(keyDomain, keyID)
	if err != nil {
		return nil, err
	}
	counter, err := c.derive(counterDomain, keyID)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	out := make([]byte, len(data))
	cipher.NewCTR(block, counter[:aes.BlockSize]).XORKeyStream(out, data)
	return out, nil
}

// derive answers the 32 bytes that domain, which ends in a zero byte, stands for
// in the encryption of the rendition of keyID.
func (c imageCipher) derive(domain, keyID string) ([]byte, error) {
	if c.rawToken == "" || c.subject == "" || keyID == "" {
		return nil, errInvalidImageCipherMaterial
	}
	mac := hmac.New(sha256.New, []byte(c.rawToken))
	_, _ = mac.Write([]byte(domain))
	_, _ = mac.Write([]byte(c.subject))
	_, _ = mac.Write([]byte{0})
	_, _ = mac.Write([]byte(keyID))
	return mac.Sum(nil), nil
}
