package maintenancejobs

import (
	"time"

	"github.com/riverqueue/river"
)

// SetTurnWait shortens how long a pass waits for another replica's pass, so a
// test of two replicas does not wait out passTurnWait.
func (j *Jobs) SetTurnWait(wait time.Duration) { j.turnWait = wait }

// EveryArgs is the args of every registered kind.
func EveryArgs() []river.JobArgs {
	var every []river.JobArgs
	for _, r := range registrations() {
		every = append(every, r.args)
	}
	return every
}
