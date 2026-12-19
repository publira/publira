// Package announcementaudience is the audience a targeted announcement is
// addressed to: the conditions a reader has to meet every one of, as
// announcements.audience stores them and as the admin API sends them.
//
// The stored form names series and plans by their internal ids, so a public id
// that changes does not redirect an announcement already posted, and the admin
// API names them the same way. [FromProto] checks them against the tenant's
// catalog and refuses what the tenant does not own;
// [Decode] is what the worker reads back before it delivers. Which readers a
// stored audience selects is answered by the database function
// announcement_audience_members, which reads the same JSON.
package announcementaudience

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/locale"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
)

// Version is the shape of the stored audience this release writes and reads.
// announcement_audience_members selects nobody for any other, so an audience a
// later release writes in a shape this one cannot evaluate is never delivered
// to everyone by it.
const Version = 1

// ErrNewerShape is what [Decode] and [Validate] answer, among the errors they
// wrap, for an audience in a shape a later release may write and this one
// cannot read: a version above [Version], or a condition type this release does
// not know. While the two releases run side by side such an audience is one for
// the newer release to evaluate rather than a stored value gone wrong.
var ErrNewerShape = errors.New("announcement audience is in a shape a later release writes")

// newerShapeError keeps the message of the error it carries, and answers
// [ErrNewerShape] to errors.Is.
type newerShapeError struct {
	err error
}

func (e *newerShapeError) Error() string { return e.err.Error() }

func (e *newerShapeError) Unwrap() error { return e.err }

func (e *newerShapeError) Is(target error) bool { return target == ErrNewerShape }

// MaxDays bounds the day counts a condition takes: ten years, past which a
// reader's history says nothing a shorter window does not.
const MaxDays = 3650

// Type names one condition, and is its "type" in the stored JSON.
type Type string

const (
	TypeFollowsSeries       Type = "follows_series"
	TypeBoughtSeriesEpisode Type = "bought_series_episode"
	TypeSubscription        Type = "subscription"
	TypeNeverPurchased      Type = "never_purchased"
	TypeLastReadDaysAgo     Type = "last_read_days_ago"
	TypeSignedUpWithinDays  Type = "signed_up_within_days"
	TypeLocale              Type = "locale"
	TypeHasMobilePushDevice Type = "has_mobile_push_device"
)

// SubscriptionState is the state a subscription condition asks for.
type SubscriptionState string

const (
	SubscriptionActive SubscriptionState = "active"
	SubscriptionEnded  SubscriptionState = "ended"
)

// Audience is a stored audience: at least one condition, each type at most
// once.
type Audience struct {
	Version    int         `json:"version"`
	Conditions []Condition `json:"conditions"`
}

// Condition is one condition of an audience. Only the fields its type takes
// are set: SeriesID for the two series conditions, PlanID and State for a
// subscription, Days for the two day counts, Locale for a locale.
type Condition struct {
	Type     Type
	SeriesID uuid.UUID
	// PlanID is nil for a subscription to any plan.
	PlanID *uuid.UUID
	State  SubscriptionState
	Days   int32
	Locale string
}

// storedCondition is every field a condition may carry in the JSON, for
// reading one back whatever its type.
type storedCondition struct {
	Type     Type              `json:"type"`
	SeriesID *uuid.UUID        `json:"series_id"`
	PlanID   *uuid.UUID        `json:"plan_id"`
	State    SubscriptionState `json:"state"`
	Days     *int32            `json:"days"`
	Locale   *string           `json:"locale"`
}

// MarshalJSON writes the fields the condition's type takes and no others, so
// the stored JSON reads as the condition it is. A subscription to any plan
// stores plan_id as null rather than leaving it out, saying so on its face.
func (c Condition) MarshalJSON() ([]byte, error) {
	switch c.Type {
	case TypeFollowsSeries, TypeBoughtSeriesEpisode:
		return json.Marshal(struct {
			Type     Type      `json:"type"`
			SeriesID uuid.UUID `json:"series_id"`
		}{c.Type, c.SeriesID})
	case TypeSubscription:
		return json.Marshal(struct {
			Type   Type              `json:"type"`
			PlanID *uuid.UUID        `json:"plan_id"`
			State  SubscriptionState `json:"state"`
		}{c.Type, c.PlanID, c.State})
	case TypeLastReadDaysAgo, TypeSignedUpWithinDays:
		return json.Marshal(struct {
			Type Type  `json:"type"`
			Days int32 `json:"days"`
		}{c.Type, c.Days})
	case TypeLocale:
		return json.Marshal(struct {
			Type   Type   `json:"type"`
			Locale string `json:"locale"`
		}{c.Type, c.Locale})
	case TypeNeverPurchased, TypeHasMobilePushDevice:
		return json.Marshal(struct {
			Type Type `json:"type"`
		}{c.Type})
	default:
		return nil, fmt.Errorf("audience condition type %q is unknown", c.Type)
	}
}

// UnmarshalJSON reads a condition back. A field its type does not take is
// ignored; one its type needs and the JSON lacks is left zero for [Validate]
// to refuse.
func (c *Condition) UnmarshalJSON(data []byte) error {
	var stored storedCondition
	if err := json.Unmarshal(data, &stored); err != nil {
		return err
	}
	*c = Condition{Type: stored.Type}
	switch stored.Type {
	case TypeFollowsSeries, TypeBoughtSeriesEpisode:
		if stored.SeriesID != nil {
			c.SeriesID = *stored.SeriesID
		}
	case TypeSubscription:
		c.PlanID = stored.PlanID
		c.State = stored.State
	case TypeLastReadDaysAgo, TypeSignedUpWithinDays:
		if stored.Days != nil {
			c.Days = *stored.Days
		}
	case TypeLocale:
		if stored.Locale != nil {
			c.Locale = *stored.Locale
		}
	}
	return nil
}

// Encode is the JSON announcements.audience stores.
func (a Audience) Encode() (json.RawMessage, error) {
	if err := Validate(a); err != nil {
		return nil, err
	}
	return json.Marshal(a)
}

// Decode reads a stored audience and validates it. A nil or JSON null raw is
// no audience: the announcement is for everyone, and ok is false.
func Decode(raw []byte) (audience Audience, ok bool, err error) {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return Audience{}, false, nil
	}
	if err := json.Unmarshal(raw, &audience); err != nil {
		return Audience{}, false, fmt.Errorf("decode announcement audience: %w", err)
	}
	if err := Validate(audience); err != nil {
		return Audience{}, false, err
	}
	return audience, true, nil
}

// Validate checks what an audience says on its own, without the tenant: the
// version, at least one condition, each type once, and the fields each type
// takes. Whether the tenant owns a series or plan, or offers a locale, is
// [FromProto]'s to check when the audience is written.
func Validate(a Audience) error {
	if a.Version != Version {
		err := fmt.Errorf("announcement audience version %d is not %d", a.Version, Version)
		if a.Version > Version {
			return &newerShapeError{err: err}
		}
		return err
	}
	if len(a.Conditions) == 0 {
		return errors.New("announcement audience has no conditions")
	}
	seen := make(map[Type]bool, len(a.Conditions))
	for _, condition := range a.Conditions {
		if seen[condition.Type] {
			return fmt.Errorf("announcement audience names %s more than once", condition.Type)
		}
		seen[condition.Type] = true
		if err := validateCondition(condition); err != nil {
			return err
		}
	}
	return nil
}

func validateCondition(c Condition) error {
	switch c.Type {
	case TypeFollowsSeries, TypeBoughtSeriesEpisode:
		if c.SeriesID == uuid.Nil {
			return fmt.Errorf("%s names no series", c.Type)
		}
	case TypeSubscription:
		if c.PlanID != nil && *c.PlanID == uuid.Nil {
			return fmt.Errorf("%s names the nil plan", c.Type)
		}
		if c.State != SubscriptionActive && c.State != SubscriptionEnded {
			return fmt.Errorf("%s state %q is neither active nor ended", c.Type, c.State)
		}
	case TypeLastReadDaysAgo, TypeSignedUpWithinDays:
		if c.Days < 1 || c.Days > MaxDays {
			return fmt.Errorf("%s days %d is outside 1 to %d", c.Type, c.Days, MaxDays)
		}
	case TypeLocale:
		if _, err := locale.Normalize(c.Locale); err != nil {
			return fmt.Errorf("%s %q is not a supported locale", c.Type, c.Locale)
		}
	case TypeNeverPurchased, TypeHasMobilePushDevice:
	default:
		return &newerShapeError{err: fmt.Errorf("announcement audience condition type %q is unknown", c.Type)}
	}
	return nil
}

// Querier is the statements that read which of the series and plans an
// audience names the tenant has.
type Querier interface {
	ListAnnouncementAudienceSeries(ctx context.Context, arg dbmodels.ListAnnouncementAudienceSeriesParams) ([]uuid.UUID, error)
	ListAnnouncementAudiencePlans(ctx context.Context, arg dbmodels.ListAnnouncementAudiencePlansParams) ([]uuid.UUID, error)
}

// FromProto turns the audience CreateAnnouncement was sent into the one it
// stores. A refusal is a [*fielderr.Invalid] naming the request field behind
// it: no condition, a type named twice, a series or plan the tenant does not
// own, a day count outside 1 to [MaxDays], a locale the tenant does not offer.
// Any other error is the database's.
func FromProto(
	ctx context.Context,
	queries Querier,
	tenant dbmodels.Tenant,
	src *publiraadminv1.AnnouncementAudience,
) (Audience, error) {
	conditions := src.GetConditions()
	if len(conditions) == 0 {
		return Audience{}, invalid("audience.conditions", errors.New("audience must name at least one condition"))
	}

	var seriesIDs, planIDs []uuid.UUID
	for i, condition := range conditions {
		series, plan, err := refsOf(condition, fmt.Sprintf("audience.conditions[%d]", i))
		if err != nil {
			return Audience{}, err
		}
		if series != uuid.Nil {
			seriesIDs = append(seriesIDs, series)
		}
		if plan != uuid.Nil {
			planIDs = append(planIDs, plan)
		}
	}
	existing, err := lookUp(ctx, queries, tenant.ID, seriesIDs, planIDs)
	if err != nil {
		return Audience{}, err
	}

	audience := Audience{Version: Version, Conditions: make([]Condition, 0, len(conditions))}
	seen := make(map[Type]bool, len(conditions))
	for i, condition := range conditions {
		field := fmt.Sprintf("audience.conditions[%d]", i)
		converted, err := conditionFromProto(condition, field, tenant, existing)
		if err != nil {
			return Audience{}, err
		}
		if seen[converted.Type] {
			return Audience{}, invalid(field, errors.New("audience must name each condition once"))
		}
		seen[converted.Type] = true
		audience.Conditions = append(audience.Conditions, converted)
	}
	return audience, nil
}

func conditionFromProto(
	src *publiraadminv1.AnnouncementAudienceCondition,
	field string,
	tenant dbmodels.Tenant,
	existing Existing,
) (Condition, error) {
	series, plan, err := refsOf(src, field)
	if err != nil {
		return Condition{}, err
	}
	seriesID := func(field string) (uuid.UUID, error) {
		if !existing.series[series] {
			return uuid.Nil, invalid(field+".series_id", errors.New("series_id must name a series of the tenant"))
		}
		return series, nil
	}
	days := func(days int32, field string) (int32, error) {
		if days < 1 || days > MaxDays {
			return 0, invalid(field, fmt.Errorf("days must be 1 to %d", MaxDays))
		}
		return days, nil
	}

	switch kind := src.GetCondition().(type) {
	case *publiraadminv1.AnnouncementAudienceCondition_FollowsSeries_:
		id, err := seriesID(field + ".follows_series")
		return Condition{Type: TypeFollowsSeries, SeriesID: id}, err
	case *publiraadminv1.AnnouncementAudienceCondition_BoughtSeriesEpisode_:
		id, err := seriesID(field + ".bought_series_episode")
		return Condition{Type: TypeBoughtSeriesEpisode, SeriesID: id}, err
	case *publiraadminv1.AnnouncementAudienceCondition_Subscription_:
		condition := Condition{Type: TypeSubscription}
		if plan != uuid.Nil {
			if !existing.plans[plan] {
				return Condition{}, invalid(field+".subscription.plan_id", errors.New("plan_id must name a subscription plan of the tenant"))
			}
			condition.PlanID = &plan
		}
		switch kind.Subscription.GetState() {
		case publiraadminv1.SubscriptionState_SUBSCRIPTION_STATE_ACTIVE:
			condition.State = SubscriptionActive
		case publiraadminv1.SubscriptionState_SUBSCRIPTION_STATE_ENDED:
			condition.State = SubscriptionEnded
		default:
			return Condition{}, invalid(field+".subscription.state", errors.New("state must be active or ended"))
		}
		return condition, nil
	case *publiraadminv1.AnnouncementAudienceCondition_NeverPurchased_:
		return Condition{Type: TypeNeverPurchased}, nil
	case *publiraadminv1.AnnouncementAudienceCondition_LastReadDaysAgo_:
		n, err := days(kind.LastReadDaysAgo.GetDays(), field+".last_read_days_ago.days")
		return Condition{Type: TypeLastReadDaysAgo, Days: n}, err
	case *publiraadminv1.AnnouncementAudienceCondition_SignedUpWithinDays_:
		n, err := days(kind.SignedUpWithinDays.GetDays(), field+".signed_up_within_days.days")
		return Condition{Type: TypeSignedUpWithinDays, Days: n}, err
	case *publiraadminv1.AnnouncementAudienceCondition_Locale_:
		code, err := locale.Normalize(kind.Locale.GetLocale())
		if err != nil || !slices.Contains(tenant.SupportedLocales, code) {
			return Condition{}, invalid(field+".locale.locale", errors.New("locale must be a locale the tenant offers"))
		}
		return Condition{Type: TypeLocale, Locale: code}, nil
	case *publiraadminv1.AnnouncementAudienceCondition_HasMobilePushDevice_:
		return Condition{Type: TypeHasMobilePushDevice}, nil
	default:
		return Condition{}, invalid(field, errors.New("condition must be set"))
	}
}

// Existing is which of the series and plans some audiences name the tenant
// still has, read for every audience a page of announcements carries in one
// query each.
type Existing struct {
	series map[uuid.UUID]bool
	plans  map[uuid.UUID]bool
}

// LookUpExisting reads which of the series and plans the audiences name the
// tenant still has, for [ToProto].
func LookUpExisting(ctx context.Context, queries Querier, tenantID uuid.UUID, audiences ...Audience) (Existing, error) {
	var seriesIDs, planIDs []uuid.UUID
	for _, audience := range audiences {
		for _, condition := range audience.Conditions {
			if condition.SeriesID != uuid.Nil {
				seriesIDs = append(seriesIDs, condition.SeriesID)
			}
			if condition.PlanID != nil {
				planIDs = append(planIDs, *condition.PlanID)
			}
		}
	}
	return lookUp(ctx, queries, tenantID, seriesIDs, planIDs)
}

// seriesID is the id ToProto answers for a stored series: empty once the
// series is gone.
func (e Existing) seriesID(id uuid.UUID) string {
	if !e.series[id] {
		return ""
	}
	return id.String()
}

// planID is seriesID for a plan.
func (e Existing) planID(id uuid.UUID) string {
	if !e.plans[id] {
		return ""
	}
	return id.String()
}

// ToProto answers a stored audience as the admin API sends it. A series or
// plan deleted since the announcement was posted is answered empty.
func ToProto(a Audience, existing Existing) *publiraadminv1.AnnouncementAudience {
	conditions := make([]*publiraadminv1.AnnouncementAudienceCondition, 0, len(a.Conditions))
	for _, c := range a.Conditions {
		out := &publiraadminv1.AnnouncementAudienceCondition{}
		switch c.Type {
		case TypeFollowsSeries:
			out.Condition = &publiraadminv1.AnnouncementAudienceCondition_FollowsSeries_{
				FollowsSeries: &publiraadminv1.AnnouncementAudienceCondition_FollowsSeries{
					SeriesId: existing.seriesID(c.SeriesID),
				},
			}
		case TypeBoughtSeriesEpisode:
			out.Condition = &publiraadminv1.AnnouncementAudienceCondition_BoughtSeriesEpisode_{
				BoughtSeriesEpisode: &publiraadminv1.AnnouncementAudienceCondition_BoughtSeriesEpisode{
					SeriesId: existing.seriesID(c.SeriesID),
				},
			}
		case TypeSubscription:
			subscription := &publiraadminv1.AnnouncementAudienceCondition_Subscription{
				State: publiraadminv1.SubscriptionState_SUBSCRIPTION_STATE_ACTIVE,
			}
			if c.State == SubscriptionEnded {
				subscription.State = publiraadminv1.SubscriptionState_SUBSCRIPTION_STATE_ENDED
			}
			if c.PlanID != nil {
				subscription.PlanId = existing.planID(*c.PlanID)
			}
			out.Condition = &publiraadminv1.AnnouncementAudienceCondition_Subscription_{Subscription: subscription}
		case TypeNeverPurchased:
			out.Condition = &publiraadminv1.AnnouncementAudienceCondition_NeverPurchased_{
				NeverPurchased: &publiraadminv1.AnnouncementAudienceCondition_NeverPurchased{},
			}
		case TypeLastReadDaysAgo:
			out.Condition = &publiraadminv1.AnnouncementAudienceCondition_LastReadDaysAgo_{
				LastReadDaysAgo: &publiraadminv1.AnnouncementAudienceCondition_LastReadDaysAgo{Days: c.Days},
			}
		case TypeSignedUpWithinDays:
			out.Condition = &publiraadminv1.AnnouncementAudienceCondition_SignedUpWithinDays_{
				SignedUpWithinDays: &publiraadminv1.AnnouncementAudienceCondition_SignedUpWithinDays{Days: c.Days},
			}
		case TypeLocale:
			out.Condition = &publiraadminv1.AnnouncementAudienceCondition_Locale_{
				Locale: &publiraadminv1.AnnouncementAudienceCondition_Locale{Locale: c.Locale},
			}
		case TypeHasMobilePushDevice:
			out.Condition = &publiraadminv1.AnnouncementAudienceCondition_HasMobilePushDevice_{
				HasMobilePushDevice: &publiraadminv1.AnnouncementAudienceCondition_HasMobilePushDevice{},
			}
		}
		conditions = append(conditions, out)
	}
	return &publiraadminv1.AnnouncementAudience{Conditions: conditions}
}

// readRef reads the primary key a condition names a series or a plan by, which
// is uuid.Nil when the field is empty. field is the path of the condition's own
// message, under which a malformed key is refused.
func readRef(raw, field, noun string) (uuid.UUID, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return uuid.Nil, nil
	}
	id, err := uuid.Parse(raw)
	if err != nil || id == uuid.Nil {
		return uuid.Nil, invalid(field+"."+noun+"_id", fmt.Errorf("%s_id is not an identifier", noun))
	}
	return id, nil
}

// refsOf reads the series or the plan a condition names. A condition of
// another type names neither.
func refsOf(src *publiraadminv1.AnnouncementAudienceCondition, field string) (series, plan uuid.UUID, err error) {
	switch kind := src.GetCondition().(type) {
	case *publiraadminv1.AnnouncementAudienceCondition_FollowsSeries_:
		series, err = readRef(kind.FollowsSeries.GetSeriesId(), field+".follows_series", "series")
	case *publiraadminv1.AnnouncementAudienceCondition_BoughtSeriesEpisode_:
		series, err = readRef(kind.BoughtSeriesEpisode.GetSeriesId(), field+".bought_series_episode", "series")
	case *publiraadminv1.AnnouncementAudienceCondition_Subscription_:
		plan, err = readRef(kind.Subscription.GetPlanId(), field+".subscription", "plan")
	}
	return series, plan, err
}

// lookUp reads which of the series and plans the tenant has, skipping the
// query for a kind nothing names.
func lookUp(ctx context.Context, queries Querier, tenantID uuid.UUID, seriesIDs, planIDs []uuid.UUID) (Existing, error) {
	existing := Existing{series: map[uuid.UUID]bool{}, plans: map[uuid.UUID]bool{}}
	if len(seriesIDs) > 0 {
		ids, err := queries.ListAnnouncementAudienceSeries(ctx, dbmodels.ListAnnouncementAudienceSeriesParams{TenantID: tenantID, Ids: seriesIDs})
		if err != nil {
			return Existing{}, fmt.Errorf("list audience series: %w", err)
		}
		for _, id := range ids {
			existing.series[id] = true
		}
	}
	if len(planIDs) > 0 {
		ids, err := queries.ListAnnouncementAudiencePlans(ctx, dbmodels.ListAnnouncementAudiencePlansParams{TenantID: tenantID, Ids: planIDs})
		if err != nil {
			return Existing{}, fmt.Errorf("list audience plans: %w", err)
		}
		for _, id := range ids {
			existing.plans[id] = true
		}
	}
	return existing, nil
}

func invalid(field string, err error) error {
	return &fielderr.Invalid{Field: field, Err: err}
}
