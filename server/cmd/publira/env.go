package main

import (
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/publira/publira/server/internal/secretenv"
)

// dbURLFromEnv reads the connection one role's pool opens with, from the file
// name+"_FILE" names or from name itself, falling back to that role's
// development URL. PUBLIRA_DB_URL is deliberately not a link in
// the chain: it is the migration tooling's connection, the superuser locally,
// so falling back to it would hand a process more privilege than its role
// wherever the variable is left unset, which is exactly the mistake production
// must not make. An unset variable lands on the role's development password
// and fails to authenticate instead.
func dbURLFromEnv(name, fallback string) (string, error) {
	url, err := secretenv.Lookup(name)
	if err != nil || url != "" {
		return url, err
	}
	return fallback, nil
}

func addrFromEnv(name, fallback string) string {
	if addr := strings.TrimSpace(os.Getenv(name)); addr != "" {
		return addr
	}
	return fallback
}

// envDuration reads a Go duration of zero or more. Like the helpers below, it
// answers fallback only while the variable is unset or blank: a value it
// cannot use is refused with the variable's name rather than replaced by the
// default, which would leave a typo running on a setting nobody chose.
func envDuration(name string, fallback time.Duration) (time.Duration, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return fallback, nil
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d < 0 {
		return 0, fmt.Errorf("%s must be a Go duration of zero or more, such as 15m, got %q", name, raw)
	}
	return d, nil
}

// envInt reads a whole number of zero or more.
func envInt(name string, fallback int) (int, error) {
	return envWhole(name, fallback, strconv.IntSize)
}

// envInt32 reads a whole number of zero or more that fits the int32 its
// setting is held in, so a larger one is refused rather than wrapped.
func envInt32(name string, fallback int32) (int32, error) {
	n, err := envWhole(name, int(fallback), 32)
	return int32(n), err
}

func envWhole(name string, fallback, bits int) (int, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return fallback, nil
	}
	n, err := strconv.ParseInt(raw, 10, bits)
	if err != nil || n < 0 {
		return 0, fmt.Errorf("%s must be a whole number of zero or more, got %q", name, raw)
	}
	return int(n), nil
}

// envSeconds reads a whole number of seconds, which is the unit the interval
// variables have carried since they configured processes of their own. An
// interval of no time at all has no meaning, so it starts at one second.
func envSeconds(name string, fallback time.Duration) (time.Duration, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return fallback, nil
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || n < 1 || n > int64(math.MaxInt64/time.Second) {
		return 0, fmt.Errorf("%s must be a whole number of seconds of at least 1, got %q", name, raw)
	}
	return time.Duration(n) * time.Second, nil
}
