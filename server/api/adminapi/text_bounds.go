package adminapi

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/rpcerrors"
)

// The upper lengths, in characters, of the free text the catalogue, its pages,
// and access tickets store. A title or a name is one line that a list shows
// beside a hundred others, so it is held to what a volume title and a page slug
// already are; a synopsis or an Author's profile is prose a page shows on its
// own. The tenant console's forms keep each field inside the same length.
const (
	maxCatalogTitleRunes     = 255
	maxCatalogProseRunes     = 10_000
	maxAccessTicketNoteRunes = 1_000
)

// refuseTextOverBound refuses a value of more than maxRunes characters with a
// field violation on field. It counts the value as it would be stored, white
// space included, so padding cannot carry a value past the bound.
func refuseTextOverBound(value string, maxRunes int, field string) error {
	if utf8.RuneCountInString(value) > maxRunes {
		return rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("%s must be at most %d characters", field, maxRunes), field)
	}
	return nil
}

// normalizeCatalogLine answers a title or a name as it is stored: trimmed of
// surrounding white space, which a client other than the tenant console may
// send. It refuses with a field violation on field a value that is empty once
// trimmed, or longer than a title or a name may be.
func normalizeCatalogLine(value, field string) (string, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return "", rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("%s is required", field), field)
	}
	if err := refuseTextOverBound(trimmed, maxCatalogTitleRunes, field); err != nil {
		return "", err
	}
	return trimmed, nil
}
