package announcementaudience

import (
	"context"
	"encoding/json"
	"slices"
	"testing"

	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
)

// stubQuerier holds one tenant's series and plans.
type stubQuerier struct {
	series map[uuid.UUID]string
	plans  map[uuid.UUID]string
}

func (s stubQuerier) ListAnnouncementAudienceSeries(_ context.Context, arg dbmodels.ListAnnouncementAudienceSeriesParams) ([]dbmodels.ListAnnouncementAudienceSeriesRow, error) {
	var rows []dbmodels.ListAnnouncementAudienceSeriesRow
	for id, publicID := range s.series {
		if slices.Contains(arg.PublicIds, publicID) || slices.Contains(arg.Ids, id) {
			rows = append(rows, dbmodels.ListAnnouncementAudienceSeriesRow{ID: id, PublicID: publicID})
		}
	}
	return rows, nil
}

func (s stubQuerier) ListAnnouncementAudiencePlans(_ context.Context, arg dbmodels.ListAnnouncementAudiencePlansParams) ([]dbmodels.ListAnnouncementAudiencePlansRow, error) {
	var rows []dbmodels.ListAnnouncementAudiencePlansRow
	for id, publicID := range s.plans {
		if slices.Contains(arg.PublicIds, publicID) || slices.Contains(arg.Ids, id) {
			rows = append(rows, dbmodels.ListAnnouncementAudiencePlansRow{ID: id, PublicID: publicID})
		}
	}
	return rows, nil
}

var (
	seriesID = uuid.MustParse("01970000-0000-7000-8000-000000000001")
	planID   = uuid.MustParse("01970000-0000-7000-8000-000000000002")
	tenant   = dbmodels.Tenant{ID: uuid.New(), DefaultLocale: "ja", SupportedLocales: []string{"ja", "en"}}
	catalog  = stubQuerier{
		series: map[uuid.UUID]string{seriesID: "SERIES000001"},
		plans:  map[uuid.UUID]string{planID: "PLAN00000001"},
	}
)

// reference is how a test names the series and the plan: by id, by public id,
// or by both, as ToProto answers them.
type reference struct {
	seriesID, seriesPublicID string
	planID, planPublicID     string
}

var (
	byID       = reference{seriesID: seriesID.String(), planID: planID.String()}
	byPublicID = reference{seriesPublicID: "SERIES000001", planPublicID: "PLAN00000001"}
	byBoth     = reference{seriesID: seriesID.String(), seriesPublicID: "SERIES000001", planID: planID.String(), planPublicID: "PLAN00000001"}
)

func everyCondition(ref reference) *publiraadminv1.AnnouncementAudience {
	return &publiraadminv1.AnnouncementAudience{Conditions: []*publiraadminv1.AnnouncementAudienceCondition{
		{Condition: &publiraadminv1.AnnouncementAudienceCondition_FollowsSeries_{FollowsSeries: &publiraadminv1.AnnouncementAudienceCondition_FollowsSeries{SeriesId: ref.seriesID, SeriesPublicId: ref.seriesPublicID}}},                                                        //nolint:staticcheck // exercise the deprecated field while the previous release still uses it
		{Condition: &publiraadminv1.AnnouncementAudienceCondition_BoughtSeriesEpisode_{BoughtSeriesEpisode: &publiraadminv1.AnnouncementAudienceCondition_BoughtSeriesEpisode{SeriesId: ref.seriesID, SeriesPublicId: ref.seriesPublicID}}},                                      //nolint:staticcheck // exercise the deprecated field while the previous release still uses it
		{Condition: &publiraadminv1.AnnouncementAudienceCondition_Subscription_{Subscription: &publiraadminv1.AnnouncementAudienceCondition_Subscription{PlanId: ref.planID, PlanPublicId: ref.planPublicID, State: publiraadminv1.SubscriptionState_SUBSCRIPTION_STATE_ENDED}}}, //nolint:staticcheck // exercise the deprecated field while the previous release still uses it
		{Condition: &publiraadminv1.AnnouncementAudienceCondition_NeverPurchased_{NeverPurchased: &publiraadminv1.AnnouncementAudienceCondition_NeverPurchased{}}},
		{Condition: &publiraadminv1.AnnouncementAudienceCondition_LastReadDaysAgo_{LastReadDaysAgo: &publiraadminv1.AnnouncementAudienceCondition_LastReadDaysAgo{Days: 30}}},
		{Condition: &publiraadminv1.AnnouncementAudienceCondition_SignedUpWithinDays_{SignedUpWithinDays: &publiraadminv1.AnnouncementAudienceCondition_SignedUpWithinDays{Days: MaxDays}}},
		{Condition: &publiraadminv1.AnnouncementAudienceCondition_Locale_{Locale: &publiraadminv1.AnnouncementAudienceCondition_Locale{Locale: "en"}}},
		{Condition: &publiraadminv1.AnnouncementAudienceCondition_HasMobilePushDevice_{HasMobilePushDevice: &publiraadminv1.AnnouncementAudienceCondition_HasMobilePushDevice{}}},
	}}
}

// Every condition survives the trip from the request to the stored JSON and
// back to the answer, and the JSON names series and plans by id. The answer
// names them by public id too, for the console of the previous release.
func TestEveryConditionRoundTripsThroughTheStoredForm(t *testing.T) {
	audience, err := FromProto(context.Background(), catalog, tenant, everyCondition(byID))
	if err != nil {
		t.Fatalf("FromProto: %v", err)
	}
	encoded, err := audience.Encode()
	if err != nil {
		t.Fatalf("Encode: %v", err)
	}
	want := `{"version":1,"conditions":[` +
		`{"type":"follows_series","series_id":"` + seriesID.String() + `"},` +
		`{"type":"bought_series_episode","series_id":"` + seriesID.String() + `"},` +
		`{"type":"subscription","plan_id":"` + planID.String() + `","state":"ended"},` +
		`{"type":"never_purchased"},` +
		`{"type":"last_read_days_ago","days":30},` +
		`{"type":"signed_up_within_days","days":3650},` +
		`{"type":"locale","locale":"en"},` +
		`{"type":"has_mobile_push_device"}]}`
	if string(encoded) != want {
		t.Fatalf("stored = %s\nwant     %s", encoded, want)
	}

	decoded, ok, err := Decode(encoded)
	if err != nil || !ok {
		t.Fatalf("Decode = %v, %v", ok, err)
	}
	names, err := LookUpPublicIDs(context.Background(), catalog, tenant.ID, decoded)
	if err != nil {
		t.Fatalf("LookUpPublicIDs: %v", err)
	}
	if answered, want := ToProto(decoded, names), everyCondition(byBoth); !proto.Equal(answered, want) {
		t.Fatalf("answered = %v, want %v", answered, want)
	}
}

// The console of the previous release names series and plans by public id
// alone, and is stored the same audience; an id sent beside a public id wins.
func TestAConditionByPublicIDStoresTheSameAudience(t *testing.T) {
	want, err := FromProto(context.Background(), catalog, tenant, everyCondition(byID))
	if err != nil {
		t.Fatalf("FromProto by id: %v", err)
	}
	for name, sent := range map[string]*publiraadminv1.AnnouncementAudience{
		"by public id": everyCondition(byPublicID),
		"by both":      everyCondition(byBoth),
		"by an id and another public id": everyCondition(reference{
			seriesID: seriesID.String(), seriesPublicID: "ELSEWHERE001",
			planID: planID.String(), planPublicID: "ELSEWHERE001",
		}),
	} {
		t.Run(name, func(t *testing.T) {
			got, err := FromProto(context.Background(), catalog, tenant, sent)
			if err != nil {
				t.Fatalf("FromProto: %v", err)
			}
			if !slices.EqualFunc(got.Conditions, want.Conditions, sameCondition) {
				t.Fatalf("stored = %+v, want %+v", got.Conditions, want.Conditions)
			}
		})
	}
}

func sameCondition(a, b Condition) bool {
	samePlan := (a.PlanID == nil) == (b.PlanID == nil) && (a.PlanID == nil || *a.PlanID == *b.PlanID)
	a.PlanID, b.PlanID = nil, nil
	return samePlan && a == b
}

// A series or plan deleted since the announcement was posted is answered with
// neither identifier, so the console tells it apart from one it can show.
func TestToProtoAnswersAGoneSeriesWithNoIdentifier(t *testing.T) {
	audience, err := FromProto(context.Background(), catalog, tenant, everyCondition(byID))
	if err != nil {
		t.Fatalf("FromProto: %v", err)
	}
	names, err := LookUpPublicIDs(context.Background(), stubQuerier{}, tenant.ID, audience)
	if err != nil {
		t.Fatalf("LookUpPublicIDs: %v", err)
	}
	answered := ToProto(audience, names)
	if got := answered.GetConditions()[0].GetFollowsSeries(); got.GetSeriesId() != "" || got.GetSeriesPublicId() != "" { //nolint:staticcheck // exercise the deprecated field while the previous release still uses it
		t.Fatalf("follows_series = %v, want no identifier", got)
	}
	if got := answered.GetConditions()[2].GetSubscription(); got.GetPlanId() != "" || got.GetPlanPublicId() != "" { //nolint:staticcheck // exercise the deprecated field while the previous release still uses it
		t.Fatalf("subscription = %v, want no identifier", got)
	}
}

// A subscription to any plan is stored with plan_id null, and read back as one.
func TestASubscriptionToAnyPlanStoresANullPlan(t *testing.T) {
	audience, err := FromProto(context.Background(), catalog, tenant, &publiraadminv1.AnnouncementAudience{Conditions: []*publiraadminv1.AnnouncementAudienceCondition{
		{Condition: &publiraadminv1.AnnouncementAudienceCondition_Subscription_{Subscription: &publiraadminv1.AnnouncementAudienceCondition_Subscription{State: publiraadminv1.SubscriptionState_SUBSCRIPTION_STATE_ACTIVE}}},
	}})
	if err != nil {
		t.Fatalf("FromProto: %v", err)
	}
	encoded, err := audience.Encode()
	if err != nil {
		t.Fatalf("Encode: %v", err)
	}
	if want := `{"version":1,"conditions":[{"type":"subscription","plan_id":null,"state":"active"}]}`; string(encoded) != want {
		t.Fatalf("stored = %s, want %s", encoded, want)
	}
	decoded, _, err := Decode(encoded)
	if err != nil || decoded.Conditions[0].PlanID != nil {
		t.Fatalf("Decode = %+v, %v; want a subscription to any plan", decoded, err)
	}
}

// Each refusal names the field it is about.
func TestFromProtoRefusesWhatTheTenantCannotAddress(t *testing.T) {
	condition := func(c *publiraadminv1.AnnouncementAudienceCondition) *publiraadminv1.AnnouncementAudience {
		return &publiraadminv1.AnnouncementAudience{Conditions: []*publiraadminv1.AnnouncementAudienceCondition{c}}
	}
	for _, tc := range []struct {
		name     string
		audience *publiraadminv1.AnnouncementAudience
		field    string
	}{
		{"no conditions", &publiraadminv1.AnnouncementAudience{}, "audience.conditions"},
		{"an unset condition", condition(&publiraadminv1.AnnouncementAudienceCondition{}), "audience.conditions[0]"},
		{"another tenant's series", condition(&publiraadminv1.AnnouncementAudienceCondition{Condition: &publiraadminv1.AnnouncementAudienceCondition_BoughtSeriesEpisode_{BoughtSeriesEpisode: &publiraadminv1.AnnouncementAudienceCondition_BoughtSeriesEpisode{SeriesId: uuid.NewString()}}}), "audience.conditions[0].bought_series_episode.series_id"},
		{"another tenant's series by public id", condition(&publiraadminv1.AnnouncementAudienceCondition{Condition: &publiraadminv1.AnnouncementAudienceCondition_BoughtSeriesEpisode_{BoughtSeriesEpisode: &publiraadminv1.AnnouncementAudienceCondition_BoughtSeriesEpisode{SeriesPublicId: "ELSEWHERE001"}}}), "audience.conditions[0].bought_series_episode.series_public_id"}, //nolint:staticcheck // exercise the deprecated field while the previous release still uses it
		{"no series", condition(&publiraadminv1.AnnouncementAudienceCondition{Condition: &publiraadminv1.AnnouncementAudienceCondition_FollowsSeries_{FollowsSeries: &publiraadminv1.AnnouncementAudienceCondition_FollowsSeries{}}}), "audience.conditions[0].follows_series.series_id"},
		{"a series id that is not an identifier", condition(&publiraadminv1.AnnouncementAudienceCondition{Condition: &publiraadminv1.AnnouncementAudienceCondition_FollowsSeries_{FollowsSeries: &publiraadminv1.AnnouncementAudienceCondition_FollowsSeries{SeriesId: "SERIES000001"}}}), "audience.conditions[0].follows_series.series_id"},
		{"another tenant's plan", condition(&publiraadminv1.AnnouncementAudienceCondition{Condition: &publiraadminv1.AnnouncementAudienceCondition_Subscription_{Subscription: &publiraadminv1.AnnouncementAudienceCondition_Subscription{PlanId: uuid.NewString(), State: publiraadminv1.SubscriptionState_SUBSCRIPTION_STATE_ACTIVE}}}), "audience.conditions[0].subscription.plan_id"},
		{"another tenant's plan by public id", condition(&publiraadminv1.AnnouncementAudienceCondition{Condition: &publiraadminv1.AnnouncementAudienceCondition_Subscription_{Subscription: &publiraadminv1.AnnouncementAudienceCondition_Subscription{PlanPublicId: "ELSEWHERE001", State: publiraadminv1.SubscriptionState_SUBSCRIPTION_STATE_ACTIVE}}}), "audience.conditions[0].subscription.plan_public_id"}, //nolint:staticcheck // exercise the deprecated field while the previous release still uses it
		{"a plan id that is not an identifier", condition(&publiraadminv1.AnnouncementAudienceCondition{Condition: &publiraadminv1.AnnouncementAudienceCondition_Subscription_{Subscription: &publiraadminv1.AnnouncementAudienceCondition_Subscription{PlanId: "PLAN00000001", State: publiraadminv1.SubscriptionState_SUBSCRIPTION_STATE_ACTIVE}}}), "audience.conditions[0].subscription.plan_id"},
		{"no subscription state", condition(&publiraadminv1.AnnouncementAudienceCondition{Condition: &publiraadminv1.AnnouncementAudienceCondition_Subscription_{Subscription: &publiraadminv1.AnnouncementAudienceCondition_Subscription{}}}), "audience.conditions[0].subscription.state"},
		{"no days", condition(&publiraadminv1.AnnouncementAudienceCondition{Condition: &publiraadminv1.AnnouncementAudienceCondition_LastReadDaysAgo_{LastReadDaysAgo: &publiraadminv1.AnnouncementAudienceCondition_LastReadDaysAgo{}}}), "audience.conditions[0].last_read_days_ago.days"},
		{"a locale the tenant does not offer", condition(&publiraadminv1.AnnouncementAudienceCondition{Condition: &publiraadminv1.AnnouncementAudienceCondition_Locale_{Locale: &publiraadminv1.AnnouncementAudienceCondition_Locale{Locale: "ko"}}}), "audience.conditions[0].locale.locale"},
		{"a type twice", &publiraadminv1.AnnouncementAudience{Conditions: []*publiraadminv1.AnnouncementAudienceCondition{everyCondition(byID).Conditions[3], everyCondition(byID).Conditions[3]}}, "audience.conditions[1]"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := FromProto(context.Background(), catalog, tenant, tc.audience)
			if got := fielderr.Field(err); got != tc.field {
				t.Fatalf("refused field = %q (err=%v), want %q", got, err, tc.field)
			}
		})
	}
}

// No audience decodes as none, so an announcement for everyone is never
// refused by the worker.
func TestDecodeReadsNoAudienceAsEveryone(t *testing.T) {
	for _, raw := range [][]byte{nil, []byte("null")} {
		if _, ok, err := Decode(raw); ok || err != nil {
			t.Fatalf("Decode(%q) = %v, %v; want no audience", raw, ok, err)
		}
	}
	if _, _, err := Decode(json.RawMessage(`{"version": 1, "conditions": [{"type": "follows_series"}]}`)); err == nil {
		t.Fatal("Decode of a series condition with no series succeeded")
	}
}
