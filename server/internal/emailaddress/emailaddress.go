// Package emailaddress decides what an address field accepts, the lowercased
// form of an email address, and when two addresses reach one inbox.
package emailaddress

import (
	"net/mail"
	"strings"
)

// Parse answers the address raw names, without the space around it and
// without the display name mail.ParseAddress also accepts around an address,
// as in John <john@example.com>: an error when raw is not one address.
//
// Every field that takes an account's address, or the one a mail goes to,
// reads what the form sent through Parse and goes on with what it answers.
// What is stored, mailed, rate-limited, and compared with the accounts
// already there is the address alone, or one inbox could hold an account per
// display name, a request under a display name would look up no account, and
// the mail guard would count each display name as a mailbox of its own. A
// field whose value is written into a header as saved, such as a sender
// address, refuses a display name instead (emailsettings.IsBareAddress).
//
// The address keeps the case it was typed in; a caller that stores it
// normalizes what Parse answers. A local part that needs quoting keeps its
// quotes, as in "a b"@example.com, so what Parse answers is an address that
// parses again and that a relay takes in RCPT TO.
func Parse(raw string) (string, error) {
	address, err := mail.ParseAddress(strings.TrimSpace(raw))
	if err != nil {
		return "", err
	}
	// Address drops the quotes around a local part; String puts back the ones
	// it needs and, without a name, answers the address in angle brackets.
	quoted := (&mail.Address{Address: address.Address}).String()
	return strings.TrimSuffix(strings.TrimPrefix(quoted, "<"), ">"), nil
}

// Normalize answers an address without the space around it, and lowercased
// whole, local part included: the form every path that writes an address
// stores it in, an account's, an operator's, an invitation's, and an email
// change's alike, and the one the login guard counts attempts by. The lookups
// compare addresses lowercased the same way, so John@Example.com and
// john@example.com are one account's address whichever way it is typed to sign
// in. The database refuses an account's or an operator's address that
// lower(... COLLATE pg_c_utf8) would change, so what this answers has to be
// what that leaves as it is.
//
// RFC 5321 lets a mail server tell the case of a local part apart, but no
// provider readers use does, and an address that signs in only when typed in
// its original case is one a reader cannot get back into. Unlike [Canonical],
// the sub-address tag is kept: john+news@example.com is an address an account
// can be opened with, and it is that account's address alone.
//
// It does not validate: a caller that takes an address from a form reads it
// through [Parse] first and normalizes what that answers.
func Normalize(address string) string {
	return strings.ToLower(strings.TrimSpace(address))
}

// Canonical answers the form in which two addresses that reach one inbox
// compare equal: address lowercased, with the sub-address tag, the + and
// whatever follows it in the local part, dropped. john+news@Example.com and
// john@example.com are both john@example.com.
//
// The form decides comparisons and nothing else: what is stored and mailed is
// the address with its tag, in the form [Normalize] answers. Provider-specific
// rules, such as Gmail ignoring dots, are not applied; the tag is the one
// convention shared across providers.
//
// The local part is everything before the last @, since a quoted local part
// may hold an @ of its own and mail.ParseAddress accepts one. A string with no
// @ has no local part and is only lowercased.
//
// The database's canonical_email function is the same rule for the lookups
// made in SQL, and TestDBCanonicalEmailMatchesTheServer holds the two together.
func Canonical(address string) string {
	lowered := strings.ToLower(address)
	at := strings.LastIndexByte(lowered, '@')
	if at < 0 {
		return lowered
	}
	mailbox, _, _ := strings.Cut(lowered[:at], "+")
	return mailbox + lowered[at:]
}
