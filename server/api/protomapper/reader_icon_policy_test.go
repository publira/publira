package protomapper

import (
	"errors"
	"testing"

	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/usericon"
)

func TestReaderIconPolicyRoundTripsEveryPolicy(t *testing.T) {
	stored := []string{usericon.PolicyUpload, usericon.PolicyPreset, usericon.PolicyDisabled}
	checkRoundTrips(t, publiratypesv1.ReaderIconPolicy_name, stored, ReaderIconPolicyToStored, ReaderIconPolicyFromStored)
}

func TestReaderIconPolicyFromStoredFailsOnAValueItDoesNotKnow(t *testing.T) {
	if _, err := ReaderIconPolicyFromStored("generated"); !errors.Is(err, usericon.ErrUnresolvedPolicy) {
		t.Fatalf("err = %v, want ErrUnresolvedPolicy", err)
	}
}

func TestReaderIconPolicyToStoredRejectsUnspecified(t *testing.T) {
	if _, err := ReaderIconPolicyToStored(publiratypesv1.ReaderIconPolicy_READER_ICON_POLICY_UNSPECIFIED); !errors.Is(err, ErrInvalidReaderIconPolicy) {
		t.Fatalf("err = %v, want ErrInvalidReaderIconPolicy", err)
	}
}
