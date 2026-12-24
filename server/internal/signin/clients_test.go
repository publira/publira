package signin

import (
	"slices"
	"strings"
	"testing"
)

func TestAccountNameFallsBackToTheAddressAndIsCut(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct{ name, want string }{
		{"Reader", "Reader"},
		{"", "staff"},
		{strings.Repeat("名", 12), strings.Repeat("名", 10)},
	} {
		if got := (Claims{Name: tc.name}).AccountName("staff@example.com", 10); got != tc.want {
			t.Errorf("AccountName of %q = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestSpentNonceHashesCoverBothFormsOfTheNonce(t *testing.T) {
	t.Parallel()

	hashed := HashNonce("nonce")
	if got := (Claims{Nonce: "nonce"}).SpentNonceHashes(); !slices.Equal(got, []string{hashed}) {
		t.Errorf("hashes of a plain nonce = %v, want %v", got, hashed)
	}
	if got := (Claims{Nonce: hashed}).SpentNonceHashes(); !slices.Equal(got, []string{HashNonce(hashed), hashed}) {
		t.Errorf("hashes of a hashed nonce = %v, want both forms", got)
	}
}
