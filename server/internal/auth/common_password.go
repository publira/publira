package auth

import (
	_ "embed"
	"strings"
	"sync"
)

// commonPasswordList holds the 10,000 most common passwords that the length
// rule of [CheckNewPassword] lets through, lowercased, one a line, the most
// common first. OWASP ASVS 5.0 (6.2.4) asks for at least the top 3,000 that
// match a service's own rule; a list cut before that filter would be mostly
// passwords of six or seven characters, which are refused already.
//
// They come from the ten million passwords Mark Burnett released to the public
// domain, as ranked in SecLists' xato-net-10-million-passwords-100000.txt at
// commit 879c3d8bc9d0740f002b1ceccebce66a195aa2b1, whose license is in
// common_passwords.LICENSE.
//
//go:embed common_passwords.txt
var commonPasswordList string

var commonPasswords = sync.OnceValue(func() map[string]struct{} {
	lines := strings.Split(strings.TrimSpace(commonPasswordList), "\n")
	passwords := make(map[string]struct{}, len(lines))
	for _, line := range lines {
		passwords[line] = struct{}{}
	}
	return passwords
})

// isCommonPassword reports whether password is on the list in any case:
// Password and PASSWORD are guessed right after password.
func isCommonPassword(password string) bool {
	_, common := commonPasswords()[strings.ToLower(password)]
	return common
}
