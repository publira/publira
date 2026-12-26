package pagination

import (
	"time"

	"github.com/google/uuid"
)

// Tokens builds the previous and next tokens of a page Page has trimmed. A side
// with more rows gets one that encode makes from the row at that end.
//
// A page with no rows was reached through a token whose boundary row is gone,
// and gets the token recovery makes, pointing back to where the client came
// from. An empty first page gets none. recovery returns an empty string when the
// request's own token was a recovery token, so that a client is not sent back
// and forth between empty pages, and is nil for a list whose rows are never
// removed.
func Tokens[T any](
	cursor Cursor,
	rows []T,
	hasMore bool,
	encode func(Direction, T) string,
	recovery func(Direction) string,
) (previous, next string) {
	if len(rows) > 0 {
		hasPrevious, hasNext := Neighbors(cursor, hasMore)
		if hasPrevious {
			previous = encode(Backward, rows[0])
		}
		if hasNext {
			next = encode(Forward, rows[len(rows)-1])
		}
		return previous, next
	}
	if recovery == nil {
		return "", ""
	}
	switch cursor.Direction {
	case Forward:
		return recovery(Backward), ""
	case Backward:
		return "", recovery(Forward)
	default:
		return "", ""
	}
}

// TimeUUIDTokens is Tokens for a list sorted by a time and an id, which boundary
// reads from a row. cursor and keys are what the request's token decoded to, and
// the zero ListKey stands for a list whose tokens carry no key.
func TimeUUIDTokens[T any](
	list ListKey,
	cursor Cursor,
	keys TimeUUIDKeys,
	rows []T,
	hasMore bool,
	boundary func(T) (time.Time, uuid.UUID),
) (previous, next string) {
	return Tokens(cursor, rows, hasMore,
		func(direction Direction, row T) string {
			at, id := boundary(row)
			return list.EncodeTimeUUID(direction, at, id)
		},
		func(direction Direction) string {
			if keys.Inclusive {
				return ""
			}
			return list.EncodeTimeUUIDRecovery(direction, keys.Time, keys.ID)
		},
	)
}

// CountUUIDTokens is TimeUUIDTokens for a list sorted by a count and an id.
func CountUUIDTokens[T any](
	list ListKey,
	cursor Cursor,
	keys CountUUIDKeys,
	rows []T,
	hasMore bool,
	boundary func(T) (int64, uuid.UUID),
) (previous, next string) {
	return Tokens(cursor, rows, hasMore,
		func(direction Direction, row T) string {
			count, id := boundary(row)
			return list.EncodeCountUUID(direction, count, id)
		},
		func(direction Direction) string {
			if keys.Inclusive {
				return ""
			}
			return list.EncodeCountUUIDRecovery(direction, keys.Count, keys.ID)
		},
	)
}
