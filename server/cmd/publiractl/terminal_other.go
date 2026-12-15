//go:build !(linux || darwin || dragonfly || freebsd || netbsd || openbsd)

package main

import "errors"

// maskEcho is unsupported where publiractl ships no build; a secret is given
// through its --*-file, --*-stdin, or --*-env flag there.
func maskEcho(int) (func() error, error) {
	return nil, errors.New("this platform has no masked prompt; give the secret with its -file, -stdin, or -env flag")
}
