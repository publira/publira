package protomapper

import (
	"database/sql"
	"errors"
	"fmt"
	"maps"
	"slices"
	"testing"
)

// protoEnum is a generated enum.
type protoEnum interface {
	~int32
	fmt.Stringer
}

// namedValues answers every value of a generated enum, given its _name map,
// but UNSPECIFIED, which names nothing to store.
func namedValues[E protoEnum](names map[int32]string) []E {
	values := make([]E, 0, len(names))
	for _, number := range slices.Sorted(maps.Keys(names)) {
		if number != 0 {
			values = append(values, E(number))
		}
	}
	return values
}

// checkRoundTrips fails unless every value of the enum maps to a stored value
// and back, and the values stored that way are exactly wantStored, so neither
// side can grow a value the other does not know.
func checkRoundTrips[E protoEnum](t *testing.T, names map[int32]string, wantStored []string, toStored func(E) (string, error), fromStored func(string) (E, error)) {
	t.Helper()
	var got []string
	for _, value := range namedValues[E](names) {
		stored, err := toStored(value)
		if err != nil {
			t.Errorf("%s to stored: %v", value, err)
			continue
		}
		got = append(got, stored)
		back, err := fromStored(stored)
		if err != nil {
			t.Errorf("%s from stored %q: %v", value, stored, err)
			continue
		}
		if back != value {
			t.Errorf("round trip of %s through %q = %s", value, stored, back)
		}
	}
	slices.Sort(got)
	if want := slices.Sorted(slices.Values(wantStored)); !slices.Equal(got, want) {
		t.Errorf("stored values of the enum = %q, want %q", got, want)
	}
}

// statedOverride adapts a mapper onto a nullable column to checkRoundTrips,
// where a named value stored as NULL is an error.
func statedOverride[E protoEnum](toStored func(E) (sql.NullString, error)) func(E) (string, error) {
	return func(value E) (string, error) {
		stored, err := toStored(value)
		if err == nil && !stored.Valid {
			err = errors.New("stored as NULL")
		}
		return stored.String, err
	}
}
