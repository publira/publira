package pagination_test

import (
	"errors"
	"math"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/pagination"
)

func TestCursorUnbind(t *testing.T) {
	cursor := pagination.Cursor{Direction: pagination.Backward, Keys: []string{"surface:web", "title_asc", "Alpha"}}

	for name, tc := range map[string]struct {
		keys []string
		want []string
		err  error
	}{
		"one key":               {keys: []string{"surface:web"}, want: []string{"title_asc", "Alpha"}},
		"several keys":          {keys: []string{"surface:web", "title_asc"}, want: []string{"Alpha"}},
		"another first key":     {keys: []string{"surface:app"}, err: pagination.ErrListMismatch},
		"another later key":     {keys: []string{"surface:web", "title_desc"}, err: pagination.ErrListMismatch},
		"more keys than it has": {keys: []string{"surface:web", "title_asc", "Alpha", "Beta"}, err: pagination.ErrListMismatch},
	} {
		t.Run(name, func(t *testing.T) {
			got, err := cursor.Unbind(tc.keys...)
			if !errors.Is(err, tc.err) || !slices.Equal(got.Keys, tc.want) {
				t.Fatalf("Unbind() = %v, %v; want %v, %v", got.Keys, err, tc.want, tc.err)
			}
			if err == nil && got.Direction != pagination.Backward {
				t.Fatalf("direction = %q, want it kept", got.Direction)
			}
		})
	}
}

func TestBindTokens(t *testing.T) {
	previous, next := "", pagination.Encode(pagination.Forward, "a|b", "c")
	pagination.BindTokens("surface:web", &previous, &next)

	if previous != "" {
		t.Fatalf("previous = %q, want an empty token left empty", previous)
	}
	if want := pagination.Encode(pagination.Forward, "surface:web", "a|b", "c"); next != want {
		t.Fatalf("next = %q, want %q", next, want)
	}
}

func TestKeyReaderReadsEachKind(t *testing.T) {
	id := uuid.MustParse("019d008d-184d-7d31-a78a-89728a746e38")
	reader := pagination.Cursor{Keys: []string{
		"inclusive", "2147483647", "9223372036854775807", "2026-03-18T09:10:11.5+09:00", id.String(), "inclusive",
	}}.Reader()

	if got := reader.Text(); got != "inclusive" {
		t.Errorf("Text() = %q", got)
	}
	if got := reader.Int32(); got != math.MaxInt32 {
		t.Errorf("Int32() = %d", got)
	}
	if got := reader.Int64(); got != math.MaxInt64 {
		t.Errorf("Int64() = %d", got)
	}
	if got, want := reader.Time(), time.Date(2026, time.March, 18, 0, 10, 11, 500_000_000, time.UTC); got != want {
		t.Errorf("Time() = %v, want %v", got, want)
	}
	if got := reader.UUID(); got != id {
		t.Errorf("UUID() = %v", got)
	}
	if inclusive, err := reader.EndInclusive(); !inclusive || err != nil {
		t.Errorf("EndInclusive() = %v, %v; want a recovery token", inclusive, err)
	}
}

func TestKeyReaderEnd(t *testing.T) {
	for name, tc := range map[string]struct {
		keys          []string
		wantEnd       error
		wantInclusive bool
		wantRecovery  error
	}{
		"all keys read":         {keys: []string{"1"}},
		"recovery token":        {keys: []string{"1", "inclusive"}, wantEnd: pagination.ErrInvalidToken, wantInclusive: true},
		"unknown last key":      {keys: []string{"1", "exclusive"}, wantEnd: pagination.ErrInvalidToken, wantRecovery: pagination.ErrInvalidToken},
		"a key after inclusive": {keys: []string{"1", "inclusive", "extra"}, wantEnd: pagination.ErrInvalidToken, wantRecovery: pagination.ErrInvalidToken},
		"no key":                {wantEnd: pagination.ErrInvalidToken, wantRecovery: pagination.ErrInvalidToken},
		"not a number":          {keys: []string{"one"}, wantEnd: pagination.ErrInvalidToken, wantRecovery: pagination.ErrInvalidToken},
		"past int32":            {keys: []string{"2147483648"}, wantEnd: pagination.ErrInvalidToken, wantRecovery: pagination.ErrInvalidToken},
		"only inclusive":        {keys: []string{"inclusive"}, wantEnd: pagination.ErrInvalidToken, wantRecovery: pagination.ErrInvalidToken},
	} {
		t.Run(name, func(t *testing.T) {
			reader := pagination.Cursor{Keys: tc.keys}.Reader()
			reader.Int32()
			if err := reader.End(); !errors.Is(err, tc.wantEnd) {
				t.Errorf("End() = %v, want %v", err, tc.wantEnd)
			}

			reader = pagination.Cursor{Keys: tc.keys}.Reader()
			reader.Int32()
			inclusive, err := reader.EndInclusive()
			if inclusive != tc.wantInclusive || !errors.Is(err, tc.wantRecovery) {
				t.Errorf("EndInclusive() = %v, %v; want %v, %v", inclusive, err, tc.wantInclusive, tc.wantRecovery)
			}
		})
	}
}

// Every read after a failed one answers a zero value, so a later key that does
// parse cannot clear the failure.
func TestKeyReaderKeepsItsFirstFailure(t *testing.T) {
	reader := pagination.Cursor{Keys: []string{"one", "2"}}.Reader()
	first, second := reader.Int32(), reader.Int32()
	if first != 0 || second != 0 {
		t.Fatalf("reads = %d, %d; want zero values", first, second)
	}
	if _, err := reader.EndInclusive(); !errors.Is(err, pagination.ErrInvalidToken) {
		t.Fatalf("EndInclusive() error = %v, want ErrInvalidToken", err)
	}
}

func TestRecoverOnce(t *testing.T) {
	recovery := func(direction pagination.Direction) string { return "recovery-" + string(direction) }
	encode := func(pagination.Direction, string) string { return "boundary" }

	for name, tc := range map[string]struct {
		direction      pagination.Direction
		inclusive      bool
		previous, next string
	}{
		"empty page after a boundary":        {direction: pagination.Forward, previous: "recovery-b"},
		"empty page before a boundary":       {direction: pagination.Backward, next: "recovery-f"},
		"empty page after a recovery token":  {direction: pagination.Forward, inclusive: true},
		"empty page before a recovery token": {direction: pagination.Backward, inclusive: true},
	} {
		t.Run(name, func(t *testing.T) {
			previous, next := pagination.Tokens(pagination.Cursor{Direction: tc.direction}, []string(nil), false, encode, pagination.RecoverOnce(tc.inclusive, recovery))
			if previous != tc.previous || next != tc.next {
				t.Fatalf("Tokens() = %q, %q; want %q, %q", previous, next, tc.previous, tc.next)
			}
		})
	}
}
