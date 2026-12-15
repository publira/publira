package protomapper

import (
	"errors"
	"testing"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

func TestCommentReportReasonRoundTripsEveryReason(t *testing.T) {
	for _, reason := range []publirav1.CommentReportReason{
		publirav1.CommentReportReason_COMMENT_REPORT_REASON_SPAM,
		publirav1.CommentReportReason_COMMENT_REPORT_REASON_ABUSE,
		publirav1.CommentReportReason_COMMENT_REPORT_REASON_SPOILER,
		publirav1.CommentReportReason_COMMENT_REPORT_REASON_OTHER,
	} {
		stored, err := CommentReportReasonToStored(reason)
		if err != nil {
			t.Fatalf("CommentReportReasonToStored(%s): %v", reason, err)
		}
		if back := CommentReportReasonFromStored(stored); back != reason {
			t.Fatalf("round trip of %s through %q = %s", reason, stored, back)
		}
	}
}

func TestCommentReportReasonToStoredRefusesAReasonItDoesNotStore(t *testing.T) {
	for _, reason := range []publirav1.CommentReportReason{
		publirav1.CommentReportReason_COMMENT_REPORT_REASON_UNSPECIFIED,
		publirav1.CommentReportReason(99),
	} {
		if _, err := CommentReportReasonToStored(reason); !errors.Is(err, ErrUnknownCommentReportReason) {
			t.Fatalf("CommentReportReasonToStored(%d) err = %v, want ErrUnknownCommentReportReason", reason, err)
		}
	}
}

func TestCommentReportReasonFromStoredAnswersUnspecifiedForAValueItDoesNotKnow(t *testing.T) {
	if got := CommentReportReasonFromStored("harassment"); got != publirav1.CommentReportReason_COMMENT_REPORT_REASON_UNSPECIFIED {
		t.Fatalf("CommentReportReasonFromStored(harassment) = %s, want unspecified", got)
	}
}
