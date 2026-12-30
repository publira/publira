package protomapper

import (
	"errors"
	"testing"

	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func TestSurfaceAvailabilityRoundTripsEveryAvailability(t *testing.T) {
	stored := []string{availabilityAll, surfaceWeb, surfaceApp}
	checkRoundTrips(t, publiratypesv1.SurfaceAvailability_name, stored, SeriesSurfaceAvailabilityToStored, SurfaceAvailabilityFromStored)
	checkRoundTrips(t, publiratypesv1.SurfaceAvailability_name, stored, statedOverride(SurfaceAvailabilityOverrideToStored), SurfaceAvailabilityFromStored)
}

func TestSurfaceAvailabilityFromStoredRejectsAnUnknownValue(t *testing.T) {
	if _, err := SurfaceAvailabilityFromStored("tv"); !errors.Is(err, ErrUnknownSurfaceAvailability) {
		t.Fatalf("error = %v, want ErrUnknownSurfaceAvailability", err)
	}
}

func TestSurfaceAvailabilityToStoredRejectsAnUnknownEnumValue(t *testing.T) {
	if _, err := SeriesSurfaceAvailabilityToStored(publiratypesv1.SurfaceAvailability(99)); !errors.Is(err, ErrInvalidSurfaceAvailability) {
		t.Fatalf("series error = %v, want ErrInvalidSurfaceAvailability", err)
	}
	if _, err := SurfaceAvailabilityOverrideToStored(publiratypesv1.SurfaceAvailability(99)); !errors.Is(err, ErrInvalidSurfaceAvailability) {
		t.Fatalf("override error = %v, want ErrInvalidSurfaceAvailability", err)
	}
}

// A series request that leaves availability unstated is shown on both
// surfaces, where an episode request that does the same follows its series.
func TestUnspecifiedAvailabilityStoresBothOnASeriesAndNothingOnAnEpisode(t *testing.T) {
	series, err := SeriesSurfaceAvailabilityToStored(publiratypesv1.SurfaceAvailability_SURFACE_AVAILABILITY_UNSPECIFIED)
	if err != nil || series != availabilityAll {
		t.Fatalf("series availability = %q, %v, want %q", series, err, availabilityAll)
	}
	override, err := SurfaceAvailabilityOverrideToStored(publiratypesv1.SurfaceAvailability_SURFACE_AVAILABILITY_UNSPECIFIED)
	if err != nil || override.Valid {
		t.Fatalf("episode override = %v, %v, want none", override, err)
	}
}

// A caller that names no surface is answered as the storefront, so a client
// written before surfaces existed keeps seeing what it saw.
func TestClientSurfaceDefaultsToTheWeb(t *testing.T) {
	cases := map[publiratypesv1.ClientSurface]string{
		publiratypesv1.ClientSurface_CLIENT_SURFACE_UNSPECIFIED: surfaceWeb,
		publiratypesv1.ClientSurface_CLIENT_SURFACE_WEB:         surfaceWeb,
		publiratypesv1.ClientSurface_CLIENT_SURFACE_APP:         surfaceApp,
	}
	for number := range publiratypesv1.ClientSurface_name {
		surface := publiratypesv1.ClientSurface(number)
		want, ok := cases[surface]
		if !ok {
			t.Errorf("no stored surface expected for %s", surface)
			continue
		}
		got, err := ClientSurfaceToStored(surface)
		if err != nil || got != want {
			t.Errorf("ClientSurfaceToStored(%s) = %q, %v, want %q", surface, got, err, want)
		}
	}
	if _, err := ClientSurfaceToStored(publiratypesv1.ClientSurface(99)); !errors.Is(err, ErrInvalidClientSurface) {
		t.Fatalf("error = %v, want ErrInvalidClientSurface", err)
	}
}

func TestPurchasableOn(t *testing.T) {
	tests := []struct {
		stored, surface string
		want            bool
	}{
		{availabilityAll, surfaceWeb, true},
		{availabilityAll, surfaceApp, true},
		{surfaceWeb, surfaceWeb, true},
		{surfaceWeb, surfaceApp, false},
		{surfaceApp, surfaceApp, true},
		{surfaceApp, surfaceWeb, false},
	}
	for _, tc := range tests {
		got, err := PurchasableOn(tc.stored, tc.surface)
		if err != nil || got != tc.want {
			t.Fatalf("PurchasableOn(%q, %q) = %v, %v, want %v", tc.stored, tc.surface, got, err, tc.want)
		}
	}
	if _, err := PurchasableOn("tv", surfaceWeb); !errors.Is(err, ErrUnknownSurfaceAvailability) {
		t.Fatalf("PurchasableOn of an unknown value error = %v, want ErrUnknownSurfaceAvailability", err)
	}
}
