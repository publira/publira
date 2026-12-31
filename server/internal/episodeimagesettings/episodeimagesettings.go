// Package episodeimagesettings holds whether a tenant has the pages of its
// episodes delivered as shuffled tiles, a puzzle, rather than whole.
//
// The image routes decide by it what a page is delivered as, and the APIs which
// URL they hand out of it, so the two read it through this package alike.
package episodeimagesettings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"strconv"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/dberr"
	"github.com/publira/publira/server/internal/imageprocessor"
)

const (
	// ActionSettingsUpdated is the audit action of a change to the settings.
	ActionSettingsUpdated = "tenant_episode_image_settings_updated"
	// AuditTargetType is the audit target type of a change to the settings.
	AuditTargetType = "tenant_episode_image_settings"

	// puzzleParam is the query parameter of the URL of a page that is delivered as
	// a puzzle, with the version of the layout as its value.
	puzzleParam = "puzzle"
)

var (
	// ErrRevisionConflict refuses a save based on another revision than the stored
	// one.
	ErrRevisionConflict = errors.New("the episode image settings have changed since they were read")
	// ErrNoProcessor refuses to have pages shuffled where nothing makes an atlas.
	ErrNoProcessor = errors.New("episode pages cannot be shuffled without the image processing service")
)

// Settings is how a tenant's episode pages are delivered. Its zero value is what
// a tenant that has saved nothing has.
type Settings struct {
	PagesShuffled bool
	// Revision is that of the stored row, and zero without one.
	Revision int64
}

// Querier reads the settings.
type Querier interface {
	GetTenantEpisodeImageSettings(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantEpisodeImageSetting, error)
}

// Writer writes the settings.
type Writer interface {
	LockTenantEpisodeImageSettings(ctx context.Context, tenantID uuid.UUID) (dbmodels.TenantEpisodeImageSetting, error)
	InsertTenantEpisodeImageSettings(ctx context.Context, arg dbmodels.InsertTenantEpisodeImageSettingsParams) (dbmodels.TenantEpisodeImageSetting, error)
	UpdateTenantEpisodeImageSettings(ctx context.Context, arg dbmodels.UpdateTenantEpisodeImageSettingsParams) (dbmodels.TenantEpisodeImageSetting, error)
}

// Get reads the tenant's settings.
func Get(ctx context.Context, q Querier, tenantID uuid.UUID) (Settings, error) {
	return read(q.GetTenantEpisodeImageSettings(ctx, tenantID))
}

func read(row dbmodels.TenantEpisodeImageSetting, err error) (Settings, error) {
	if errors.Is(err, sql.ErrNoRows) {
		return Settings{}, nil
	}
	if err != nil {
		return Settings{}, fmt.Errorf("read the episode image settings: %w", err)
	}
	return Settings{PagesShuffled: row.PagesShuffled, Revision: row.Revision}, nil
}

// Update stores pagesShuffled over the settings of expectedRevision, in the
// transaction q is on, and answers what is stored and whether that changed
// anything. hasProcessor says that this install has the image processing service.
func Update(ctx context.Context, q Writer, tenantID uuid.UUID, pagesShuffled bool, expectedRevision int64, hasProcessor bool) (stored Settings, changed bool, err error) {
	current, err := read(q.LockTenantEpisodeImageSettings(ctx, tenantID))
	switch {
	case err != nil:
		return Settings{}, false, err
	case current.Revision != expectedRevision:
		return Settings{}, false, ErrRevisionConflict
	case current.PagesShuffled == pagesShuffled:
		return current, false, nil
	case pagesShuffled && !hasProcessor:
		return Settings{}, false, ErrNoProcessor
	}

	var row dbmodels.TenantEpisodeImageSetting
	if current.Revision == 0 {
		row, err = q.InsertTenantEpisodeImageSettings(ctx, dbmodels.InsertTenantEpisodeImageSettingsParams{TenantID: tenantID, PagesShuffled: pagesShuffled})
	} else {
		row, err = q.UpdateTenantEpisodeImageSettings(ctx, dbmodels.UpdateTenantEpisodeImageSettingsParams{TenantID: tenantID, PagesShuffled: pagesShuffled})
	}
	if dberr.IsUniqueViolation(err) {
		// Another first save was committed after the lock found no row.
		return Settings{}, false, ErrRevisionConflict
	}
	if err != nil {
		return Settings{}, false, fmt.Errorf("write the episode image settings: %w", err)
	}
	return Settings{PagesShuffled: row.PagesShuffled, Revision: row.Revision}, true, nil
}

// PageQuery is the query of the URL of an episode page, which is empty for a page
// that is delivered whole.
func PageQuery(puzzle bool) string {
	if !puzzle {
		return ""
	}
	return "?" + puzzleParam + "=" + puzzleVersion
}

var puzzleVersion = strconv.Itoa(imageprocessor.PuzzleVersion)

// IsPageQuery reports whether q, the query of a request for a page, names the
// same delivery as [PageQuery] does for puzzle. A request in the other form is
// answered by the setting all the same, but no cache may keep the answer: its URL
// is the one the APIs hand out once the setting has changed.
func IsPageQuery(q url.Values, puzzle bool) bool {
	if !puzzle {
		return !q.Has(puzzleParam)
	}
	return q.Get(puzzleParam) == puzzleVersion
}
