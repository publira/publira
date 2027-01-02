package platformconfig

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/publira/publira/server/internal/fielderr"
)

// FieldConsoleName is the field a refused console name names, spelled as
// UpdatePlatformSettingsRequest spells it.
const FieldConsoleName = "console_name"

// maxConsoleNameRunes bounds the Platform Console's name, which leads the
// subject of every mail to an operator. It counts code points rather than
// bytes, so the limit is the same whatever script the name is written in.
const maxConsoleNameRunes = 50

var (
	errConsoleNameTooLong = fmt.Errorf("console_name must be at most %d characters", maxConsoleNameRunes)
	errConsoleNameControl = errors.New("console_name must not contain line breaks or control characters")
)

// validateConsoleName answers the name p points to without the space around
// it, passing nil through. A line break is refused before that space is
// trimmed, so one at either end is refused as one inside the name is.
func validateConsoleName(p *string) (*string, error) {
	if p == nil {
		return nil, nil
	}
	if strings.ContainsFunc(*p, breaksALine) {
		return nil, &fielderr.Invalid{Field: FieldConsoleName, Err: errConsoleNameControl}
	}
	name := strings.TrimSpace(*p)
	if utf8.RuneCountInString(name) > maxConsoleNameRunes {
		return nil, &fielderr.Invalid{Field: FieldConsoleName, Err: errConsoleNameTooLong}
	}
	return &name, nil
}

// breaksALine reports whether r is a control character, or one of Unicode's
// own line and paragraph separators, which are not.
func breaksALine(r rune) bool {
	return unicode.In(r, unicode.Cc, unicode.Zl, unicode.Zp)
}

// consoleNameColumn is how name is stored: NULL for none.
func consoleNameColumn(name string) sql.NullString {
	return sql.NullString{String: name, Valid: name != ""}
}
