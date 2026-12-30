package protomapper

import (
	"errors"
	"testing"

	"github.com/publira/publira/server/internal/googletag"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func TestGoogleTagServingModeRoundTripsEveryMode(t *testing.T) {
	checkRoundTrips(t, publiratypesv1.GoogleTagServingMode_name, googletag.SupportedServingModes, GoogleTagServingModeToStored, GoogleTagServingModeFromStored)
}

func TestGoogleTagServingModeFromStoredRejectsAValueNamingNoMode(t *testing.T) {
	if _, err := GoogleTagServingModeFromStored("proxy"); !errors.Is(err, googletag.ErrUnresolvedServingMode) {
		t.Fatalf("GoogleTagServingModeFromStored error = %v, want ErrUnresolvedServingMode", err)
	}
}

func TestGoogleTagServingModeToStoredRejectsUnspecified(t *testing.T) {
	if _, err := GoogleTagServingModeToStored(publiratypesv1.GoogleTagServingMode_GOOGLE_TAG_SERVING_MODE_UNSPECIFIED); !errors.Is(err, ErrInvalidGoogleTagServingMode) {
		t.Fatalf("GoogleTagServingModeToStored error = %v, want ErrInvalidGoogleTagServingMode", err)
	}
}
