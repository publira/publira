package pageslug_test

import (
	"slices"
	"testing"

	"github.com/publira/publira/server/internal/pageslug"
)

func TestReservedFirstSegment(t *testing.T) {
	tests := []struct {
		slug         string
		wantSegment  string
		wantReserved bool
	}{
		{slug: "/login", wantSegment: "login", wantReserved: true},
		{slug: "/settings/notifications", wantSegment: "settings", wantReserved: true},
		{slug: "/verify", wantSegment: "verify", wantReserved: true},
		{slug: "/series", wantSegment: "series"},
		{slug: "/help/login", wantSegment: "help"},
		{slug: "/login-help", wantSegment: "login-help"},
		{slug: "", wantSegment: ""},
	}
	for _, tt := range tests {
		segment, reserved := pageslug.ReservedFirstSegment(tt.slug)
		if segment != tt.wantSegment || reserved != tt.wantReserved {
			t.Errorf("ReservedFirstSegment(%q) = (%q, %v), want (%q, %v)", tt.slug, segment, reserved, tt.wantSegment, tt.wantReserved)
		}
	}
}

func TestUnreachableFirstSegment(t *testing.T) {
	tests := []struct {
		slug            string
		wantSegment     string
		wantUnreachable bool
	}{
		{slug: "/ja", wantSegment: "ja", wantUnreachable: true},
		{slug: "/en/about", wantSegment: "en", wantUnreachable: true},
		{slug: "/ko", wantSegment: "ko", wantUnreachable: true},
		{slug: "/api/x", wantSegment: "api", wantUnreachable: true},
		{slug: "/rpc", wantSegment: "rpc", wantUnreachable: true},
		{slug: "/livez", wantSegment: "livez", wantUnreachable: true},
		{slug: "/readyz", wantSegment: "readyz", wantUnreachable: true},
		{slug: "/sitemap/help", wantSegment: "sitemap", wantUnreachable: true},
		{slug: "/og", wantSegment: "og", wantUnreachable: true},
		{slug: "/og/series/1", wantSegment: "og", wantUnreachable: true},
		{slug: "/sitemaps", wantSegment: "sitemaps"},
		{slug: "/ogp", wantSegment: "ogp"},
		{slug: "/about/og", wantSegment: "about"},
		{slug: "/japan", wantSegment: "japan"},
		{slug: "/about/en", wantSegment: "about"},
		{slug: "/apis", wantSegment: "apis"},
		{slug: "/rpcs", wantSegment: "rpcs"},
		{slug: "", wantSegment: ""},
	}
	for _, tt := range tests {
		segment, unreachable := pageslug.UnreachableFirstSegment(tt.slug)
		if segment != tt.wantSegment || unreachable != tt.wantUnreachable {
			t.Errorf("UnreachableFirstSegment(%q) = (%q, %v), want (%q, %v)", tt.slug, segment, unreachable, tt.wantSegment, tt.wantUnreachable)
		}
	}
}

func TestRefusedFirstSegmentsAreTheOnesTheChecksReport(t *testing.T) {
	segments := pageslug.RefusedFirstSegments()
	if !slices.IsSorted(segments) {
		t.Fatalf("RefusedFirstSegments() = %v, want sorted", segments)
	}
	for _, segment := range segments {
		_, reserved := pageslug.ReservedFirstSegment("/" + segment)
		_, unreachable := pageslug.UnreachableFirstSegment("/" + segment)
		if !reserved && !unreachable {
			t.Errorf("RefusedFirstSegments() holds %q, which neither check reports", segment)
		}
	}
	for _, slug := range []string{"/login", "/settings/help", "/sitemap/help", "/og", "/ja", "/en/about"} {
		first, _ := pageslug.ReservedFirstSegment(slug)
		if !slices.Contains(segments, first) {
			t.Errorf("RefusedFirstSegments() = %v, missing %q", segments, first)
		}
	}
}
