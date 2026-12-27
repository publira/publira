package testutil

import (
	"math/rand/v2"
	"testing"
	"time"
)

// syntheticRounds measures rounds whose gaps are drawn from gap instead of
// timed.
func syntheticRounds(gap func() time.Duration) func(pairs int) timingRound {
	return func(pairs int) timingRound {
		gaps := make([]time.Duration, pairs)
		for i := range gaps {
			gaps[i] = gap()
		}
		return newTimingRound(gaps)
	}
}

// The spread keeps every round's tolerance above the floor, which would
// otherwise hide the chance failures being counted. A decision that failed as
// often as once in 100,000 measurements would leave no failure in this many
// less than one time in twenty.
func TestTimingsDifferRarelyFailsIdenticalTimings(t *testing.T) {
	t.Parallel()

	const (
		measurements = 300_000
		spread       = float64(10 * time.Millisecond)
	)
	for name, noise := range map[string]func(*rand.Rand) float64{
		"normal": (*rand.Rand).NormFloat64,
		"Laplace": func(r *rand.Rand) float64 {
			return r.ExpFloat64() - r.ExpFloat64()
		},
		"normal with wide outliers": func(r *rand.Rand) float64 {
			if r.IntN(10) == 0 {
				return 10 * r.NormFloat64()
			}
			return r.NormFloat64()
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			random := rand.New(rand.NewPCG(1, 2))
			run := syntheticRounds(func() time.Duration {
				return time.Duration(spread * noise(random))
			})
			failures := 0
			for range measurements {
				if _, differ := timingsDiffer(run); differ {
					failures++
				}
			}
			if failures > 0 {
				t.Fatalf("%d of %d measurements of identical timings failed, want none", failures, measurements)
			}
		})
	}
}

func TestTimingsDifferHoldsAConstantDifference(t *testing.T) {
	t.Parallel()

	const (
		measurements = 1_000
		bcryptJitter = float64(2 * time.Millisecond)
	)
	for _, difference := range []time.Duration{3 * time.Millisecond, -3 * time.Millisecond} {
		t.Run(difference.String(), func(t *testing.T) {
			t.Parallel()

			random := rand.New(rand.NewPCG(1, 2))
			run := syntheticRounds(func() time.Duration {
				return difference + time.Duration(bcryptJitter*random.NormFloat64())
			})
			for i := range measurements {
				if round, differ := timingsDiffer(run); !differ {
					t.Fatalf("measurement %d passed: %v", i, round)
				}
			}
		})
	}
}

func TestTimingsDifferNeedsEveryRoundOnTheSameSide(t *testing.T) {
	t.Parallel()

	const (
		longer  = 2 * time.Millisecond
		shorter = -longer
		within  = time.Duration(0)
	)
	for name, tc := range map[string]struct {
		gaps   []time.Duration
		rounds int
		differ bool
	}{
		"within the tolerance at once":  {[]time.Duration{within}, 1, false},
		"within it when measured again": {[]time.Duration{longer, within}, 2, false},
		"past it on the other side":     {[]time.Duration{longer, shorter}, 2, false},
		"within it in the last round":   {[]time.Duration{shorter, shorter, within}, 3, false},
		"longer in every round":         {[]time.Duration{longer, longer, longer}, 3, true},
		"shorter in every round":        {[]time.Duration{shorter, shorter, shorter}, 3, true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			rounds := 0
			_, differ := timingsDiffer(func(int) timingRound {
				round := timingRound{gap: tc.gaps[rounds], tolerance: timingFloor}
				rounds++
				return round
			})
			if differ != tc.differ || rounds != tc.rounds {
				t.Fatalf("differ = %v after %d rounds, want %v after %d", differ, rounds, tc.differ, tc.rounds)
			}
		})
	}
}

func TestTimingRoundNamesTheGapByItsSign(t *testing.T) {
	t.Parallel()

	for gap, want := range map[time.Duration]string{
		2 * time.Millisecond:  "the registered address takes 2ms more than the free one (tolerance 500µs)",
		-2 * time.Millisecond: "the registered address takes 2ms less than the free one (tolerance 500µs)",
	} {
		if got := (timingRound{gap: gap, tolerance: timingFloor}).String(); got != want {
			t.Errorf("round = %q, want %q", got, want)
		}
	}
}
