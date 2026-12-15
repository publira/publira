package protomapper

import (
	"errors"
	"fmt"

	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

// ErrUnknownCommentReportReason reports a CommentReportReason that names no
// reason this build stores, UNSPECIFIED among them.
var ErrUnknownCommentReportReason = errors.New("unknown comment report reason")

// Values of episode_comment_reports.reason, each the stored spelling of one
// CommentReportReason.
const (
	CommentReportReasonSpam    = "spam"
	CommentReportReasonAbuse   = "abuse"
	CommentReportReasonSpoiler = "spoiler"
	CommentReportReasonOther   = "other"
)

// CommentReportReasonFromStored maps episode_comment_reports.reason. A value
// this build does not know is unspecified: the deprecated string field beside
// the enum still carries it to a client that reads it.
func CommentReportReasonFromStored(stored string) publirav1.CommentReportReason {
	switch stored {
	case CommentReportReasonSpam:
		return publirav1.CommentReportReason_COMMENT_REPORT_REASON_SPAM
	case CommentReportReasonAbuse:
		return publirav1.CommentReportReason_COMMENT_REPORT_REASON_ABUSE
	case CommentReportReasonSpoiler:
		return publirav1.CommentReportReason_COMMENT_REPORT_REASON_SPOILER
	case CommentReportReasonOther:
		return publirav1.CommentReportReason_COMMENT_REPORT_REASON_OTHER
	default:
		return publirav1.CommentReportReason_COMMENT_REPORT_REASON_UNSPECIFIED
	}
}

// CommentReportReasonToStored maps a reported reason onto the value to store.
func CommentReportReasonToStored(reason publirav1.CommentReportReason) (string, error) {
	switch reason {
	case publirav1.CommentReportReason_COMMENT_REPORT_REASON_SPAM:
		return CommentReportReasonSpam, nil
	case publirav1.CommentReportReason_COMMENT_REPORT_REASON_ABUSE:
		return CommentReportReasonAbuse, nil
	case publirav1.CommentReportReason_COMMENT_REPORT_REASON_SPOILER:
		return CommentReportReasonSpoiler, nil
	case publirav1.CommentReportReason_COMMENT_REPORT_REASON_OTHER:
		return CommentReportReasonOther, nil
	default:
		return "", fmt.Errorf("%w: %d", ErrUnknownCommentReportReason, reason)
	}
}
