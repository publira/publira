package pagination

import (
	"slices"
	"strconv"
	"time"

	"github.com/google/uuid"
)

// InclusiveKey is the last key of a recovery token, whose page includes the
// boundary row once.
const InclusiveKey = "inclusive"

// Unbind takes the keys that name a list off the front of a cursor, leaving the
// sort keys, and returns ErrListMismatch for a token issued for another list.
func (c Cursor) Unbind(keys ...string) (Cursor, error) {
	if len(c.Keys) < len(keys) || !slices.Equal(c.Keys[:len(keys)], keys) {
		return Cursor{}, ErrListMismatch
	}
	return Cursor{Direction: c.Direction, Keys: c.Keys[len(keys):]}, nil
}

// BindTokens puts key in front of the keys of each token, for Unbind to take
// off. An empty token stays empty.
func BindTokens(key string, tokens ...*string) {
	for _, token := range tokens {
		cursor, err := Decode(*token)
		if err != nil || cursor.IsZero() {
			continue
		}
		*token = Encode(cursor.Direction, append([]string{key}, cursor.Keys...)...)
	}
}

// KeyReader reads the keys of a cursor one after another, for a list whose sort
// keys none of the decoders of this package fit. The first key that does not
// parse fails the reader, and End or EndInclusive reports it.
type KeyReader struct {
	keys []string
	err  error
}

// Reader reads the cursor's keys from the first.
func (c Cursor) Reader() *KeyReader {
	return &KeyReader{keys: c.Keys}
}

func readKey[T any](r *KeyReader, parse func(string) (T, error)) T {
	var none T
	if r.err != nil {
		return none
	}
	if len(r.keys) == 0 {
		r.err = ErrInvalidToken
		return none
	}
	value, err := parse(r.keys[0])
	if err != nil {
		r.err = ErrInvalidToken
		return none
	}
	r.keys = r.keys[1:]
	return value
}

// Text reads a key as it is.
func (r *KeyReader) Text() string {
	return readKey(r, func(key string) (string, error) { return key, nil })
}

// Int32 reads the key of an int4 column.
func (r *KeyReader) Int32() int32 {
	return readKey(r, func(key string) (int32, error) {
		value, err := strconv.ParseInt(key, 10, 32)
		return int32(value), err
	})
}

// Int64 reads the key of an int8 column.
func (r *KeyReader) Int64() int64 {
	return readKey(r, func(key string) (int64, error) { return strconv.ParseInt(key, 10, 64) })
}

// Time reads an instant, in UTC.
func (r *KeyReader) Time() time.Time {
	return readKey(r, func(key string) (time.Time, error) {
		at, err := time.Parse(time.RFC3339Nano, key)
		return at.UTC(), err
	})
}

// UUID reads an id.
func (r *KeyReader) UUID() uuid.UUID {
	return readKey(r, uuid.Parse)
}

// End returns ErrInvalidToken when a key did not parse or some are left.
func (r *KeyReader) End() error {
	if r.err == nil && len(r.keys) > 0 {
		r.err = ErrInvalidToken
	}
	return r.err
}

// EndInclusive is End for a list that issues recovery tokens, and reports
// whether the token is one.
func (r *KeyReader) EndInclusive() (bool, error) {
	inclusive := r.err == nil && len(r.keys) == 1 && r.keys[0] == InclusiveKey
	if inclusive {
		r.keys = nil
	}
	return inclusive, r.End()
}
