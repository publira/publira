package adminapi

import (
	"context"

	"github.com/publira/publira/server/internal/auditlog"
)

// writeChangeAudit writes the success entry of a change on queries, which is
// the querier of the transaction that makes the change, so the change and the
// entry saying who made it commit together or not at all.
//
// The recorder is not for this: it may queue the entry after the change has
// committed and drop it when the queue is full or the process stops, leaving a
// change nobody can account for. It keeps the entries that accompany no
// change: a refusal, a failure, a connection test.
func (s *adminServer) writeChangeAudit(ctx context.Context, queries auditlog.Querier, entry auditlog.TenantEntry) error {
	if err := auditlog.WriteTenant(ctx, queries, s.logger, entry); err != nil {
		return s.internalDBError(ctx, "failed to write the audit entry of a change", err,
			"tenant_id", entry.TenantID.String(), "action", entry.Action, "target_id", entry.TargetID)
	}
	return nil
}
