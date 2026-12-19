package adminapi

import (
	"context"
	"slices"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auditlog"
	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/rpcmiddleware"
)

// writeReorderAudit writes the audit entry of a reorder on the querier txCtx
// carries, so it commits with the new order. Every reorder RPC records through
// it, so that a reorder reads the same way in the log whatever it moved.
//
// The target is what holds the list: the series, for its episodes or volumes,
// identified by targetID. A list the tenant keeps only one of, such as its
// genres, passes an empty targetID and the type of what it lists: no single
// genre is the target, and the tenant's own ID there would read as one.
//
// order is the order the reorder asked for and expected the one it replaced,
// both as the IDs of the items in the list. An order equal to the one it
// replaced moves nothing, and writes no entry: it is no change anyone has to
// answer for.
func (s *adminServer) writeReorderAudit(txCtx context.Context, tenantID uuid.UUID, action, targetType, targetID string, order, expected []string) error {
	if slices.Equal(order, expected) {
		return nil
	}
	sessionCtx, ok := rpcmiddleware.SessionContextFromContext(txCtx)
	if !ok {
		return nil
	}
	return s.writeChangeAudit(txCtx, s.queriesFor(txCtx), auditlog.TenantEntry{
		TenantID:    tenantID,
		ActorUserID: sessionCtx.User.ID,
		ActorRole:   sessionCtx.Role,
		Action:      action,
		TargetType:  targetType,
		TargetID:    targetID,
		Outcome:     auditlog.OutcomeSuccess,
		ClientIP:    clientip.FromContext(txCtx),
	})
}
