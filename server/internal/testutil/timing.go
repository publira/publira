package testutil

import (
	"cmp"
	"fmt"
	"math"
	"slices"
	"testing"
	"time"
)

// TimingWarmup is how many pairs run before the measurement. Warm-up calls
// pass a negative sample number, from -1 down to -TimingWarmup.
const TimingWarmup = 5

// timingRounds is how many pairs each round of a measurement times. Two
// identical calls stray past the tolerance of one round about once in two
// hundred, which is often enough to fail pull requests that never touched the
// forms, and past all three on the same side less than once in ten million.
// The rounds grow so that a real difference the first one caught is not lost
// to the noise of the next. Together they stay under the 640 requests the
// public API's anonymous read limit admits from the one address the tests share
// (platformpolicy.Defaults), or measuring again would be refused.
var timingRounds = [...]int{60, 80, 100}

// timingFloor is the smallest gap a measurement is held to, which absorbs
// scheduler jitter on a loopback round trip.
const timingFloor = 500 * time.Microsecond

// timingRound is what one round of pairs measured.
type timingRound struct {
	// gap is the median of the registered address's time less the free one's.
	gap time.Duration
	// tolerance is how far gap may stray from zero: three standard errors of
	// that median, estimated from the spread of the gaps, and never less than
	// the floor. The bcrypt hash a sign-up spends varies by milliseconds, so a
	// fixed bound would either fail that form at random or pass anything the
	// lighter forms do.
	tolerance time.Duration
}

func newTimingRound(gaps []time.Duration) timingRound {
	sorted := slices.Clone(gaps)
	slices.Sort(sorted)
	spread := sorted[len(sorted)*3/4] - sorted[len(sorted)/4]
	deviation := float64(spread) / 1.349
	standardError := 1.2533 * deviation / math.Sqrt(float64(len(sorted)))
	return timingRound{
		gap:       sorted[len(sorted)/2],
		tolerance: max(timingFloor, time.Duration(3*standardError)),
	}
}

// side is the sign of a gap past the tolerance, and 0 for one within it.
func (r timingRound) side() int {
	if r.gap.Abs() <= r.tolerance {
		return 0
	}
	return cmp.Compare(r.gap, 0)
}

func (r timingRound) String() string {
	direction := "more"
	if r.gap < 0 {
		direction = "less"
	}
	return fmt.Sprintf("the registered address takes %v %s than the free one (tolerance %v)", r.gap.Abs(), direction, r.tolerance)
}

// timingsDiffer runs the rounds until one does not bear out the ones before
// it, and reports whether every round put the gap past its tolerance on the
// same side. It returns the last round it ran.
func timingsDiffer(run func(pairs int) timingRound) (timingRound, bool) {
	var last timingRound
	for i, pairs := range timingRounds {
		round := run(pairs)
		if round.side() == 0 || (i > 0 && round.side() != last.side()) {
			return round, false
		}
		last = round
	}
	return last, true
}

// AssertIndistinguishableTimings times a form over the loopback interface,
// where no network noise hides a difference, for a registered address and for
// an unknown one, and fails when the two take measurably different times. The
// two are alternated so a change in the machine's load falls on both alike.
// Sample numbers keep counting up from one round to the next.
func AssertIndistinguishableTimings(t *testing.T, registered, free func(sample int) error) {
	t.Helper()

	measure := func(call func(int) error, sample int) time.Duration {
		t.Helper()
		started := time.Now()
		if err := call(sample); err != nil {
			t.Fatalf("sample %d: %v", sample, err)
		}
		return time.Since(started)
	}
	for sample := range TimingWarmup {
		measure(registered, -1-sample)
		measure(free, -1-sample)
	}

	sample := 0
	round, differ := timingsDiffer(func(pairs int) timingRound {
		t.Helper()
		// Each pair is timed back to back, so what the gap between its halves
		// measures is the work behind the two answers rather than the machine's
		// load at the time.
		gaps := make([]time.Duration, 0, pairs)
		for range pairs {
			var registeredTime, freeTime time.Duration
			if sample%2 == 0 {
				registeredTime = measure(registered, sample)
				freeTime = measure(free, sample)
			} else {
				freeTime = measure(free, sample)
				registeredTime = measure(registered, sample)
			}
			gaps = append(gaps, registeredTime-freeTime)
			sample++
		}
		round := newTimingRound(gaps)
		t.Logf("%d pairs: %v", pairs, round)
		return round
	})
	if differ {
		t.Fatalf("%v, in each of %d rounds", round, len(timingRounds))
	}
}
