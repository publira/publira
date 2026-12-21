// Package buildinfo reports the version of the running binary.
//
// Telemetry needs a version to attribute a regression to a deploy, and the
// value has to survive the container build, where the source is copied
// without a .git directory and Go cannot stamp VCS information itself.
package buildinfo

import (
	"runtime/debug"
	"strings"

	"golang.org/x/mod/semver"
)

// DevVersion is reported when the binary carries no version at all: a local
// `go run` or `go build` outside a checkout.
const DevVersion = "dev"

// version is stamped at link time by the container builds:
//
//	go build -ldflags "-X github.com/publira/publira/server/internal/buildinfo.version=$VERSION"
var version string

// previousRelease is stamped beside version by the release images: the release
// before it, prereleases aside, as Git finds it from the tag.
//
//	go build -ldflags "-X github.com/publira/publira/server/internal/buildinfo.previousRelease=$PREVIOUS_RELEASE"
var previousRelease string

// vcsRevisionLength keeps the fallback revision short enough to read in a
// trace UI while staying unambiguous.
const vcsRevisionLength = 12

// Version returns, in order of preference, the version stamped at link
// time, the VCS revision Go recorded when the binary was built inside a
// checkout, the module version, or [DevVersion].
func Version() string {
	if v := strings.TrimSpace(version); v != "" {
		return v
	}

	info, ok := debug.ReadBuildInfo()
	if !ok {
		return DevVersion
	}

	for _, setting := range info.Settings {
		if setting.Key != "vcs.revision" {
			continue
		}
		if revision := strings.TrimSpace(setting.Value); revision != "" {
			if len(revision) > vcsRevisionLength {
				revision = revision[:vcsRevisionLength]
			}
			return revision
		}
	}

	// "(devel)" is what the toolchain reports for a main module built
	// outside a tagged release, which says no more than DevVersion does.
	if v := strings.TrimSpace(info.Main.Version); v != "" && v != "(devel)" {
		return v
	}

	return DevVersion
}

// Release returns the release the binary was built from, the stamped version
// when it is one ("1.2.0", "1.0.0-rc.1"), or "" for a binary that no release
// built. A VCS revision or a module version names no release, so only the
// stamp counts.
func Release() string {
	return release(version)
}

// PreviousRelease returns the release before [Release], prereleases aside, or
// "" when nothing stamped one older than it, which is always the case where
// Release is "".
func PreviousRelease() string {
	current := Release()
	previous := release(previousRelease)
	if current == "" || previous == "" || semver.Compare("v"+previous, "v"+current) >= 0 {
		return ""
	}
	return previous
}

// release returns v trimmed when it is a release version, SemVer without the
// tag's "v" and without build metadata, which an image tag cannot carry, and
// "" otherwise. [semver.Canonical] also expands the shorthands "v1" and
// "v1.2", which no tag is written as, so a value it changes is none.
func release(v string) string {
	v = strings.TrimSpace(v)
	if v == "" || strings.HasPrefix(v, "v") || semver.Canonical("v"+v) != "v"+v {
		return ""
	}
	return v
}
