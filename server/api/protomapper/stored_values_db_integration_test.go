package protomapper

import (
	"context"
	"regexp"
	"slices"
	"testing"
	"time"

	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
	"github.com/publira/publira/server/internal/testutil"
)

var quotedValue = regexp.MustCompile(`'([^']*)'`)

// storedColumn is one enum's stored form: the CHECK constraint of each column
// that holds it, and the check the values such a constraint accepts must pass.
type storedColumn struct {
	constraints []string
	check       func(t *testing.T, accepted []string)
}

func column[E protoEnum](names map[int32]string, fromStored func(string) (E, error), constraints ...string) storedColumn {
	return storedColumn{constraints: constraints, check: func(t *testing.T, accepted []string) {
		t.Helper()
		var got []E
		for _, stored := range accepted {
			value, err := fromStored(stored)
			if err != nil {
				t.Errorf("from stored %q: %v", stored, err)
				continue
			}
			got = append(got, value)
		}
		slices.Sort(got)
		if want := namedValues[E](names); !slices.Equal(got, want) {
			t.Errorf("the constraint accepts %q, which map to %v, want every value of the enum once: %v", accepted, got, want)
		}
	}}
}

// The values a column's CHECK constraint accepts and the values of its enum
// are the same set, so a migration cannot add a value the API has no name for,
// nor the API a value the database refuses.
func TestDBEveryStoredValueHasAnEnumValue(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	for _, col := range []storedColumn{
		column(publiratypesv1.AgeVerification_name, AgeVerificationFromStored, "tenant_config_age_verification_check"),
		column(publiratypesv1.AppPurchaseRoute_name, AppPurchaseRouteFromStored, "tenant_config_app_purchase_route_check"),
		column(publiratypesv1.CommentMode_name, CommentModeFromStored, "tenant_config_comment_mode_check", "series_listings_comment_mode_check"),
		column(publirav1.CommentReportReason_name, func(stored string) (publirav1.CommentReportReason, error) {
			return CommentReportReasonFromStored(stored), nil
		}, "episode_comment_reports_reason_check"),
		column(publiratypesv1.CreatorCreditSource_name, CreatorCreditSourceFromStored, "episode_creators_source_check"),
		column(publiratypesv1.GoogleTagConsentMode_name, GoogleTagConsentModeFromStored, "tenant_analytics_settings_consent_mode_check"),
		column(publiratypesv1.GoogleTagServingMode_name, GoogleTagServingModeFromStored, "tenant_analytics_settings_serving_mode_check"),
		column(publirav1.InAppPurchaseStore_name, func(stored string) (publirav1.InAppPurchaseStore, error) {
			return InAppPurchaseStoreFromStored(stored), nil
		}, "purchases_store_check", "payment_reconciliations_store_check"),
		column(publiratypesv1.PurchaseKind_name, PurchaseKindFromStored, "purchases_kind_check"),
		column(publiratypesv1.ReaderIconPolicy_name, ReaderIconPolicyFromStored, "tenant_config_reader_icon_policy_check"),
		column(publiratypesv1.ReadingDirection_name, ReadingDirectionFromStored, "series_listings_reading_direction_check", "episodes_reading_direction_check"),
		column(publiratypesv1.SeriesAgeRating_name, SeriesAgeRatingFromStored, "series_listings_age_rating_check"),
		column(publiratypesv1.SeriesStatus_name, SeriesStatusFromStored, "series_listings_status_check"),
		column(publiratypesv1.SubscriptionInterval_name, SubscriptionIntervalFromStored, "subscription_plans_recurring_interval_check"),
		column(publiratypesv1.SubscriptionPlanScope_name, SubscriptionPlanScopeFromStored, "subscription_plans_scope_check"),
		column(publiratypesv1.SubscriptionStatus_name, SubscriptionStatusFromStored, "subscriptions_status_check"),
		column(publiratypesv1.SurfaceAvailability_name, SurfaceAvailabilityFromStored,
			"series_availability_check", "episodes_availability_check",
			"tenant_config_purchase_availability_check", "series_purchase_availability_check", "episodes_purchase_availability_check"),
		column(publiratypesv1.TenantBrandMarkKind_name, TenantBrandMarkKindFromStored, "tenant_brand_marks_kind_check"),
	} {
		for _, constraint := range col.constraints {
			t.Run(constraint, func(t *testing.T) {
				var definition string
				if err := pg.DB.QueryRowContext(ctx, `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = $1`, constraint).Scan(&definition); err != nil {
					t.Fatalf("read the constraint: %v", err)
				}
				var accepted []string
				for _, match := range quotedValue.FindAllStringSubmatch(definition, -1) {
					accepted = append(accepted, match[1])
				}
				col.check(t, accepted)
			})
		}
	}
}
