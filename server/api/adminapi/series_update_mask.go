package adminapi

import (
	"errors"
	"fmt"

	"connectrpc.com/connect/v2"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// updateSeriesMaskPaths are the names UpdateSeriesRequest.update_mask may
// carry. The selectors (tenant, series_id, locale) are not written, and the
// eye-catch fields already change nothing unless they say so, so none of them
// is one.
var updateSeriesMaskPaths = map[string]struct{}{
	"title":                   {},
	"synopsis":                {},
	"is_published":            {},
	"published_at":            {},
	"reading_period_hours":    {},
	"rental_period_hours":     {},
	"bundle_discount_percent": {},
	"status":                  {},
	"weekly_schedule":         {},
	"age_rating":              {},
	"tag_names":               {},
	"creator_credits":         {},
	"comment_mode":            {},
	"reading_direction":       {},
	"spread_start_index":      {},
	"availability":            {},
	"purchase_availability":   {},
	"label_id":                {},
	"genre_ids":               {},
}

// seriesWrites says which of an UpdateSeries request's fields without presence
// the save writes. The fields with presence say it themselves.
type seriesWrites struct {
	title       bool
	publication bool
	tags        bool
	credits     bool
	genres      bool
	// label is whether an empty label_id is written too, which takes the
	// series out of its label. Without a mask an empty label_id keeps the
	// label the series has, and one that names a label is written either way.
	label bool
}

// applyUpdateSeriesMask turns an UpdateSeries request into the one the
// handler writes from. Without a mask it is the request itself, and every
// field without presence is written. With one, each field the mask does not
// name is cleared, so a field with presence reads as unstated and keeps the
// stored value, and each field it names that has presence is set, its default
// included, so it is written; the fields without presence are written only
// when named. The request the caller passed is left as it was.
func applyUpdateSeriesMask(req *publiraadminv1.UpdateSeriesRequest) (*publiraadminv1.UpdateSeriesRequest, seriesWrites, error) {
	if req.UpdateMask == nil {
		return req, seriesWrites{
			title:       true,
			publication: true,
			tags:        true,
			credits:     true,
			genres:      true,
		}, nil
	}
	paths := req.UpdateMask.GetPaths()
	if len(paths) == 0 {
		return nil, seriesWrites{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, errors.New("update_mask names no field"), "update_mask")
	}
	named := make(map[string]struct{}, len(paths))
	for _, path := range paths {
		if _, ok := updateSeriesMaskPaths[path]; !ok {
			return nil, seriesWrites{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("update_mask names %q, which this request does not write", path), "update_mask")
		}
		if _, ok := named[path]; ok {
			return nil, seriesWrites{}, rpcerrors.NewFieldViolationError(connect.CodeInvalidArgument, fmt.Errorf("update_mask names %q twice", path), "update_mask")
		}
		named[path] = struct{}{}
	}
	// One publication is stored from the two together, so naming either
	// writes both as the request holds them.
	_, isPublished := named["is_published"]
	_, publishedAt := named["published_at"]
	if isPublished || publishedAt {
		named["is_published"] = struct{}{}
		named["published_at"] = struct{}{}
	}
	masked := proto.CloneOf(req)
	message := masked.ProtoReflect()
	fields := message.Descriptor().Fields()
	for path := range updateSeriesMaskPaths {
		field := fields.ByName(protoreflect.Name(path))
		if _, ok := named[path]; !ok {
			message.Clear(field)
			continue
		}
		if !field.HasPresence() || message.Has(field) {
			continue
		}
		if field.Kind() == protoreflect.MessageKind {
			message.Mutable(field)
		} else {
			message.Set(field, field.Default())
		}
	}
	has := func(path string) bool {
		_, ok := named[path]
		return ok
	}
	return masked, seriesWrites{
		title:       has("title"),
		publication: has("is_published"),
		tags:        has("tag_names"),
		credits:     has("creator_credits"),
		genres:      has("genre_ids"),
		label:       has("label_id"),
	}, nil
}
