package publicapi

import (
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/locale"
)

// Every locale names a rental by the episode's title and the period it is
// rented for, so a catalog that drops either would show the payment page a sale
// the reader cannot tell from the permanent copy.
func TestRentalLineItemNameCarriesTheTitleAndThePeriodInEveryLocale(t *testing.T) {
	for _, code := range locale.Supported {
		t.Run(code, func(t *testing.T) {
			name, err := rentalLineItemName(code, "Episode 1", 1200)
			if err != nil {
				t.Fatalf("rentalLineItemName: %v", err)
			}
			if !strings.Contains(name, "Episode 1") {
				t.Fatalf("rentalLineItemName = %q, which leaves out the title", name)
			}
			// The period is grouped the way the locale groups digits.
			if ungrouped := strings.NewReplacer(",", "", ".", "", "\u00a0", "").Replace(name); !strings.Contains(ungrouped, "1200") {
				t.Fatalf("rentalLineItemName = %q, which leaves out the period", name)
			}
		})
	}
}

func TestRentalLineItemNameAgreesWithTheCountInEnglish(t *testing.T) {
	for hours, want := range map[int32]string{
		1:  "Episode 1 (rental, 1 hour)",
		48: "Episode 1 (rental, 48 hours)",
	} {
		got, err := rentalLineItemName("en", "Episode 1", hours)
		if err != nil {
			t.Fatalf("rentalLineItemName(%d): %v", hours, err)
		}
		if got != want {
			t.Fatalf("rentalLineItemName(%d) = %q, want %q", hours, got, want)
		}
	}
}
