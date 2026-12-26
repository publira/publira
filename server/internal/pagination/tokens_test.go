package pagination_test

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/pagination"
)

type tokenRow struct {
	at    time.Time
	count int64
	id    uuid.UUID
}

func TestTimeUUIDTokens(t *testing.T) {
	at := time.Date(2026, time.March, 18, 9, 0, 0, 0, time.UTC)
	first := tokenRow{at: at.Add(time.Hour), id: uuid.MustParse("019d008d-184d-7d31-a78a-89728a746e38")}
	last := tokenRow{at: at, id: uuid.MustParse("019d008d-184d-7d31-a78a-89728a746e39")}
	rows := []tokenRow{first, last}
	keys := pagination.TimeUUIDKeys{Time: at, ID: last.id, Valid: true}
	recovered := keys
	recovered.Inclusive = true

	for listName, list := range map[string]pagination.ListKey{
		"plain":    {},
		"filtered": pagination.NewListKey("created_at_desc").Value("status", "hidden"),
	} {
		toPrevious := list.EncodeTimeUUID(pagination.Backward, first.at, first.id)
		toNext := list.EncodeTimeUUID(pagination.Forward, last.at, last.id)
		for name, tc := range map[string]struct {
			direction              pagination.Direction
			keys                   pagination.TimeUUIDKeys
			rows                   []tokenRow
			hasMore                bool
			wantPrevious, wantNext string
		}{
			"only page":                 {rows: rows},
			"first page":                {rows: rows, hasMore: true, wantNext: toNext},
			"middle page":               {direction: pagination.Forward, keys: keys, rows: rows, hasMore: true, wantPrevious: toPrevious, wantNext: toNext},
			"last page":                 {direction: pagination.Forward, keys: keys, rows: rows, wantPrevious: toPrevious},
			"back to the first page":    {direction: pagination.Backward, keys: keys, rows: rows, wantNext: toNext},
			"empty first page":          {},
			"empty page forward":        {direction: pagination.Forward, keys: keys, wantPrevious: list.EncodeTimeUUIDRecovery(pagination.Backward, at, last.id)},
			"empty page backward":       {direction: pagination.Backward, keys: keys, wantNext: list.EncodeTimeUUIDRecovery(pagination.Forward, at, last.id)},
			"empty recovery, forward":   {direction: pagination.Forward, keys: recovered},
			"empty recovery, backwards": {direction: pagination.Backward, keys: recovered},
		} {
			t.Run(listName+"/"+name, func(t *testing.T) {
				previous, next := pagination.TimeUUIDTokens(list, pagination.Cursor{Direction: tc.direction}, tc.keys, tc.rows, tc.hasMore,
					func(row tokenRow) (time.Time, uuid.UUID) { return row.at, row.id })
				if previous != tc.wantPrevious || next != tc.wantNext {
					t.Fatalf("tokens = %q / %q, want %q / %q", previous, next, tc.wantPrevious, tc.wantNext)
				}
			})
		}
	}
}

func TestCountUUIDTokens(t *testing.T) {
	list := pagination.NewListKey("net_amount_desc").Value("from", "2026-03-01")
	row := tokenRow{count: -1200, id: uuid.MustParse("019d008d-184d-7d31-a78a-89728a746e38")}
	keys := pagination.CountUUIDKeys{Count: 40, ID: row.id, Valid: true}
	forward := pagination.Cursor{Direction: pagination.Forward}
	boundary := func(row tokenRow) (int64, uuid.UUID) { return row.count, row.id }

	previous, next := pagination.CountUUIDTokens(list, forward, keys, []tokenRow{row}, true, boundary)
	if want := list.EncodeCountUUID(pagination.Backward, -1200, row.id); previous != want {
		t.Errorf("previous = %q, want %q", previous, want)
	}
	if want := list.EncodeCountUUID(pagination.Forward, -1200, row.id); next != want {
		t.Errorf("next = %q, want %q", next, want)
	}

	previous, next = pagination.CountUUIDTokens(list, forward, keys, nil, false, boundary)
	if want := list.EncodeCountUUIDRecovery(pagination.Backward, 40, row.id); previous != want || next != "" {
		t.Errorf("empty page tokens = %q / %q, want %q and none", previous, next, want)
	}

	keys.Inclusive = true
	if previous, next = pagination.CountUUIDTokens(list, forward, keys, nil, false, boundary); previous != "" || next != "" {
		t.Errorf("empty recovery page tokens = %q / %q, want none", previous, next)
	}
}

func TestTokensWithoutRecovery(t *testing.T) {
	encode := func(pagination.Direction, tokenRow) string { return "token" }
	for _, direction := range []pagination.Direction{pagination.Forward, pagination.Backward} {
		if previous, next := pagination.Tokens(pagination.Cursor{Direction: direction}, nil, false, encode, nil); previous != "" || next != "" {
			t.Errorf("empty page tokens moving %q = %q / %q, want none", direction, previous, next)
		}
	}
}
