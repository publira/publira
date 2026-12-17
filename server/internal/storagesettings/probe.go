package storagesettings

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"

	"github.com/publira/publira/server/internal/orphanimages"
)

// ProbeKeyPrefix puts a connection test's probe object where the orphan sweep
// reclaims it, so a probe a refused or timed-out delete leaves behind is gone
// a day later rather than kept forever. No row ever names it, and the segment
// cannot be a tenant's public ID, whose Base58 alphabet has no "_" or "-".
const ProbeKeyPrefix = orphanimages.DefaultPrefix + "_connection-test/"

// ProbeBody is what a connection test writes and expects to read back.
var ProbeBody = []byte("publira storage connection test\n")

var (
	// ErrProbeUnlisted is what a listing that does not hold the object just
	// written reports. The orphan sweep decides what to delete from exactly
	// such a listing, so a bucket that answers this way is one it cannot be
	// pointed at.
	ErrProbeUnlisted = errors.New("the object just written is not in the listing")
	// ErrProbeAltered is what a read that answers with other bytes than the
	// ones just written reports: a proxy that answers 200 with a page of its
	// own would otherwise pass for a store serving images.
	ErrProbeAltered = errors.New("the object read back differs from the one written")
)

// NewProbeKey names a probe object no other test run can collide with.
func NewProbeKey() (string, error) {
	suffix := make([]byte, 16)
	if _, err := rand.Read(suffix); err != nil {
		return "", fmt.Errorf("name connection test object: %w", err)
	}
	return ProbeKeyPrefix + hex.EncodeToString(suffix) + ".txt", nil
}
