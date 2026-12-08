package outbox

import (
	"testing"
)

func TestPlatformAppURLFromEnv(t *testing.T) {
	tests := []struct {
		name    string
		value   string
		want    string
		wantSet bool
	}{
		{name: "unset answers the development address", value: "", want: DevelopmentPlatformAppURL},
		{name: "blank answers the development address", value: "  ", want: DevelopmentPlatformAppURL},
		{name: "an https origin", value: "https://platform.example.com", want: "https://platform.example.com", wantSet: true},
		{name: "an http origin with a port", value: " http://platform.localhost:13150 ", want: "http://platform.localhost:13150", wantSet: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv(PlatformAppURLEnv, tt.value)
			got, set, err := PlatformAppURLFromEnv()
			if err != nil {
				t.Fatalf("PlatformAppURLFromEnv: %v", err)
			}
			if got.String() != tt.want || set != tt.wantSet {
				t.Fatalf("PlatformAppURLFromEnv = %q, %v, want %q, %v", got, set, tt.want, tt.wantSet)
			}
		})
	}
}

func TestPlatformAppURLFromEnvRefusesAValueNoLinkCanBeBuiltOn(t *testing.T) {
	for _, value := range []string{
		"platform.example.com",
		"platform.example.com:443",
		"ftp://platform.example.com",
		"https://",
		"https:///console",
		"http://[::1",
	} {
		t.Run(value, func(t *testing.T) {
			t.Setenv(PlatformAppURLEnv, value)
			if _, set, err := PlatformAppURLFromEnv(); err == nil || !set {
				t.Fatalf("PlatformAppURLFromEnv(%q) = set %v, err %v; want set and an error", value, set, err)
			}
		})
	}
}

func TestPlatformConsoleURL(t *testing.T) {
	t.Setenv(PlatformAppURLEnv, "https://platform.example.com")
	base, _, err := PlatformAppURLFromEnv()
	if err != nil {
		t.Fatalf("PlatformAppURLFromEnv: %v", err)
	}
	cfg := EmailHandlerConfig{PlatformAppURL: base}

	got, err := cfg.platformConsoleURL("/confirm-password", "a token")
	if err != nil {
		t.Fatalf("platformConsoleURL: %v", err)
	}
	if want := "https://platform.example.com/confirm-password?token=a+token"; got != want {
		t.Fatalf("platformConsoleURL = %q, want %q", got, want)
	}
	got, err = cfg.platformConsoleURL("/login", "")
	if err != nil {
		t.Fatalf("platformConsoleURL: %v", err)
	}
	if want := "https://platform.example.com/login"; got != want {
		t.Fatalf("platformConsoleURL = %q, want %q", got, want)
	}
}

func TestPlatformConsoleURLWaitsForAnOrigin(t *testing.T) {
	if _, err := (EmailHandlerConfig{}).platformConsoleURL("/login", ""); !IsBlocked(err) {
		t.Fatalf("platformConsoleURL error = %v, want a Blocked one", err)
	}
}
