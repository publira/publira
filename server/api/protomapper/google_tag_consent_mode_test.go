package protomapper

import (
	"errors"
	"testing"

	"github.com/publira/publira/server/internal/googletag"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

func TestGoogleTagConsentModeRoundTripsEveryMode(t *testing.T) {
	checkRoundTrips(t, publiratypesv1.GoogleTagConsentMode_name, googletag.SupportedConsentModes, GoogleTagConsentModeToStored, GoogleTagConsentModeFromStored)
}

func TestGoogleTagConsentModeFromStoredRejectsAValueNamingNoMode(t *testing.T) {
	if _, err := GoogleTagConsentModeFromStored("banner"); !errors.Is(err, googletag.ErrUnresolvedConsentMode) {
		t.Fatalf("GoogleTagConsentModeFromStored error = %v, want ErrUnresolvedConsentMode", err)
	}
}

func TestGoogleTagConsentModeToStoredRejectsAValueNamingNoMode(t *testing.T) {
	for _, mode := range []publiratypesv1.GoogleTagConsentMode{
		publiratypesv1.GoogleTagConsentMode_GOOGLE_TAG_CONSENT_MODE_UNSPECIFIED,
		publiratypesv1.GoogleTagConsentMode(99),
	} {
		if _, err := GoogleTagConsentModeToStored(mode); !errors.Is(err, ErrInvalidGoogleTagConsentMode) {
			t.Fatalf("GoogleTagConsentModeToStored(%s) error = %v, want ErrInvalidGoogleTagConsentMode", mode, err)
		}
	}
}
