package protomapper

import (
	"errors"
	"fmt"

	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

// ErrUnknownCreatorCreditSource reports an episode_creators.source value this
// build does not know.
var ErrUnknownCreatorCreditSource = errors.New("unknown creator credit source")

// CreatorCreditSourceFromStored maps episode_creators.source. A value naming
// no source is reported rather than answered as unspecified, which is what a
// series' own credit, having no source, answers.
func CreatorCreditSourceFromStored(stored string) (publirattypesv1.CreatorCreditSource, error) {
	switch stored {
	case "episode":
		return publirattypesv1.CreatorCreditSource_CREATOR_CREDIT_SOURCE_EPISODE, nil
	case "series":
		return publirattypesv1.CreatorCreditSource_CREATOR_CREDIT_SOURCE_SERIES, nil
	default:
		return publirattypesv1.CreatorCreditSource_CREATOR_CREDIT_SOURCE_UNSPECIFIED, fmt.Errorf("%w: %q", ErrUnknownCreatorCreditSource, stored)
	}
}
