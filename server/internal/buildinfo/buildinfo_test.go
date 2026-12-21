package buildinfo

import "testing"

func TestVersionPrefersTheStampedValue(t *testing.T) {
	original := version
	t.Cleanup(func() { version = original })

	version = "  v1.4.2  "
	if got := Version(); got != "v1.4.2" {
		t.Errorf("Version() = %q, want v1.4.2", got)
	}
}

// Nothing stamps the test binary, and `go test` builds it without VCS
// information, so the fallback chain has to end somewhere reportable.
func TestVersionFallsBackToSomethingNonEmpty(t *testing.T) {
	original := version
	t.Cleanup(func() { version = original })

	version = ""
	if got := Version(); got == "" {
		t.Errorf("Version() = %q, want a non-empty fallback such as %q", got, DevVersion)
	}
}

func TestReleaseIsTheStampedReleaseVersion(t *testing.T) {
	original := version
	t.Cleanup(func() { version = original })

	tests := []struct {
		stamped string
		want    string
	}{
		{stamped: "1.2.0", want: "1.2.0"},
		{stamped: " 1.0.0-rc.1 ", want: "1.0.0-rc.1"},
		// What the stamp would be outside a release, or a tag's spelling
		// rather than an image's, names no release an app is built from.
		{stamped: "", want: ""},
		{stamped: DevVersion, want: ""},
		{stamped: "v1.2.0", want: ""},
		{stamped: "1.2", want: ""},
		{stamped: "1.2.0+build.1", want: ""},
		{stamped: "0123456789ab", want: ""},
	}
	for _, tt := range tests {
		version = tt.stamped
		if got := Release(); got != tt.want {
			t.Errorf("Release() with %q stamped = %q, want %q", tt.stamped, got, tt.want)
		}
	}
}

func TestPreviousReleaseIsOlderThanTheRelease(t *testing.T) {
	originalVersion, originalPrevious := version, previousRelease
	t.Cleanup(func() { version, previousRelease = originalVersion, originalPrevious })

	tests := []struct {
		version  string
		previous string
		want     string
	}{
		{version: "0.10.0", previous: "0.9.2", want: "0.9.2"},
		{version: "1.0.0-rc.2", previous: "0.9.2", want: "0.9.2"},
		{version: "0.10.0", previous: "", want: ""},
		// A previous release without a release to be previous to, or one that
		// is not older than it, is a stamp gone wrong and names nothing.
		{version: DevVersion, previous: "0.9.2", want: ""},
		{version: "0.9.2", previous: "0.9.2", want: ""},
		{version: "0.9.2", previous: "0.10.0", want: ""},
		{version: "0.10.0", previous: "v0.9.2", want: ""},
	}
	for _, tt := range tests {
		version, previousRelease = tt.version, tt.previous
		if got := PreviousRelease(); got != tt.want {
			t.Errorf("PreviousRelease() with %q after %q = %q, want %q", tt.previous, tt.version, got, tt.want)
		}
	}
}
