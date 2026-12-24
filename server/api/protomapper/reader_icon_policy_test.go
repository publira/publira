package protomapper

import (
	"errors"
	"testing"

	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/usericon"
)

func TestReaderIconPolicyRoundTripsEveryPolicy(t *testing.T) {
	for _, stored := range []string{usericon.PolicyUpload, usericon.PolicyPreset, usericon.PolicyDisabled} {
		policy, err := ReaderIconPolicyFromStored(stored)
		if err != nil {
			t.Fatalf("ReaderIconPolicyFromStored(%q): %v", stored, err)
		}
		back, err := ReaderIconPolicyToStored(policy)
		if err != nil {
			t.Fatalf("ReaderIconPolicyToStored(%s): %v", policy, err)
		}
		if back != stored {
			t.Fatalf("round trip of %q = %q", stored, back)
		}
	}
}

func TestReaderIconPolicyFromStoredFailsOnAValueItDoesNotKnow(t *testing.T) {
	if _, err := ReaderIconPolicyFromStored("generated"); !errors.Is(err, usericon.ErrUnresolvedPolicy) {
		t.Fatalf("err = %v, want ErrUnresolvedPolicy", err)
	}
}

func TestReaderIconPolicyToStoredRejectsUnspecified(t *testing.T) {
	if _, err := ReaderIconPolicyToStored(publirattypesv1.ReaderIconPolicy_READER_ICON_POLICY_UNSPECIFIED); !errors.Is(err, ErrInvalidReaderIconPolicy) {
		t.Fatalf("err = %v, want ErrInvalidReaderIconPolicy", err)
	}
}
