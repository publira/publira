// Package secretenv reads a secret a process is configured with, from a file
// or from the environment.
//
// A process's environment can be read from /proc/<pid>/environ and from
// `docker inspect`, and a file mounted into the container cannot, so the file
// is the form a deployment gives a secret in. The variable stays for a
// platform that can set a secret no other way, the same order publiractl's
// --<name>-file and --<name>-env flags keep.
package secretenv

import (
	"fmt"
	"os"
	"strings"
)

// FileSuffix ends the name of the variable that holds the path of a secret's
// file: PUBLIRA_AUTH_JWT_SECRET_FILE for PUBLIRA_AUTH_JWT_SECRET.
const FileSuffix = "_FILE"

// Lookup returns the secret name configures, without the white space around
// it: the content of the file name+[FileSuffix] names, or else name's own
// value. An empty variable reads as unset, as every other variable does, and
// "" is returned when neither is set, which leaves the caller to decide
// whether the secret is required.
//
// Setting both is an error rather than a precedence, since either answer would
// leave an operator running on a value they meant to replace. An error names
// the variables and the path, and never quotes what the file or the variable
// holds.
func Lookup(name string) (string, error) {
	fileName := name + FileSuffix
	path := strings.TrimSpace(os.Getenv(fileName))
	value := strings.TrimSpace(os.Getenv(name))
	if path == "" {
		return value, nil
	}
	if value != "" {
		return "", fmt.Errorf("%s and %s are both set; set one of them", name, fileName)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("%s: %w", fileName, err)
	}
	return strings.TrimSpace(string(raw)), nil
}
