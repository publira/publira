package rpcerrors

import (
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connectproto"
	"github.com/google/uuid"
	"google.golang.org/genproto/googleapis/rpc/errdetails"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/pagination"
	"github.com/publira/publira/server/internal/testutil"
)

func TestNewFieldViolationError(t *testing.T) {
	err := NewFieldViolationError(connect.CodeInvalidArgument, errors.New("invalid slug"), "slug")
	if err.Code() != connect.CodeInvalidArgument {
		t.Fatalf("Code() = %v, want %v", err.Code(), connect.CodeInvalidArgument)
	}
	if len(err.Details()) != 1 {
		t.Fatalf("details = %d, want 1", len(err.Details()))
	}
	detail, detailErr := connectproto.UnmarshalErrorDetail(err.Details()[0])
	if detailErr != nil {
		t.Fatalf("detail Value(): %v", detailErr)
	}
	badRequest, ok := detail.(*errdetails.BadRequest)
	if !ok {
		t.Fatalf("detail type = %T, want *errdetails.BadRequest", detail)
	}
	if len(badRequest.FieldViolations) != 1 || badRequest.FieldViolations[0].Field != "slug" {
		t.Fatalf("field violations = %#v, want slug", badRequest.FieldViolations)
	}
}

func TestNewFieldViolationErrorWithReason(t *testing.T) {
	err := NewFieldViolationErrorWithReason(connect.CodeInvalidArgument, errors.New("reserved slug"), "slug", FieldReasonPageSlugReserved)
	detail, detailErr := connectproto.UnmarshalErrorDetail(err.Details()[0])
	if detailErr != nil {
		t.Fatalf("detail Value(): %v", detailErr)
	}
	badRequest, ok := detail.(*errdetails.BadRequest)
	if !ok {
		t.Fatalf("detail type = %T, want *errdetails.BadRequest", detail)
	}
	if len(badRequest.FieldViolations) != 1 {
		t.Fatalf("field violations = %#v, want one", badRequest.FieldViolations)
	}
	violation := badRequest.FieldViolations[0]
	if violation.Field != "slug" || violation.Reason != FieldReasonPageSlugReserved {
		t.Fatalf("violation = %#v, want slug / %s", violation, FieldReasonPageSlugReserved)
	}
}

func TestNewPasswordErrorCarriesItsReason(t *testing.T) {
	tests := []struct {
		err  error
		want string
	}{
		{err: auth.ErrPasswordTooShort, want: FieldReasonPasswordTooShort},
		{err: auth.ErrPasswordTooLong, want: FieldReasonPasswordTooLong},
		{err: auth.ErrPasswordTooCommon, want: FieldReasonPasswordTooCommon},
	}
	for _, tt := range tests {
		err := NewPasswordError(tt.err, "new_password")
		if err.Code() != connect.CodeInvalidArgument {
			t.Fatalf("Code() = %v, want %v", err.Code(), connect.CodeInvalidArgument)
		}
		detail, detailErr := connectproto.UnmarshalErrorDetail(err.Details()[0])
		if detailErr != nil {
			t.Fatalf("detail Value(): %v", detailErr)
		}
		badRequest, ok := detail.(*errdetails.BadRequest)
		if !ok {
			t.Fatalf("detail type = %T, want *errdetails.BadRequest", detail)
		}
		if len(badRequest.FieldViolations) != 1 {
			t.Fatalf("field violations = %#v, want one", badRequest.FieldViolations)
		}
		violation := badRequest.FieldViolations[0]
		if violation.Field != "new_password" || violation.Reason != tt.want {
			t.Errorf("violation = %#v, want new_password / %s", violation, tt.want)
		}
	}
}

func TestNewErrorInfoError(t *testing.T) {
	err := NewErrorInfoError(connect.CodeFailedPrecondition, errors.New("invitation canceled"), ReasonInvitationCanceled)
	detail, detailErr := connectproto.UnmarshalErrorDetail(err.Details()[0])
	if detailErr != nil {
		t.Fatalf("detail Value(): %v", detailErr)
	}
	info, ok := detail.(*errdetails.ErrorInfo)
	if !ok {
		t.Fatalf("detail type = %T, want *errdetails.ErrorInfo", detail)
	}
	if info.Domain != ErrorInfoDomain || info.Reason != ReasonInvitationCanceled {
		t.Fatalf("ErrorInfo = %#v, want domain %q and reason %q", info, ErrorInfoDomain, ReasonInvitationCanceled)
	}
	if len(info.Metadata) != 0 {
		t.Fatalf("metadata = %#v, want none", info.Metadata)
	}
}

func TestNewErrorInfoErrorWithMetadata(t *testing.T) {
	err := NewErrorInfoErrorWithMetadata(
		connect.CodeFailedPrecondition,
		errors.New("creator role is used by 3 credits and cannot be deleted"),
		ReasonCreatorRoleInUse,
		map[string]string{MetadataCreditCount: "3"},
	)
	detail, detailErr := connectproto.UnmarshalErrorDetail(err.Details()[0])
	if detailErr != nil {
		t.Fatalf("detail Value(): %v", detailErr)
	}
	info, ok := detail.(*errdetails.ErrorInfo)
	if !ok {
		t.Fatalf("detail type = %T, want *errdetails.ErrorInfo", detail)
	}
	if info.Domain != ErrorInfoDomain || info.Reason != ReasonCreatorRoleInUse {
		t.Fatalf("ErrorInfo = %#v, want domain %q and reason %q", info, ErrorInfoDomain, ReasonCreatorRoleInUse)
	}
	if got := info.Metadata[MetadataCreditCount]; got != "3" {
		t.Fatalf("metadata[%q] = %q, want 3", MetadataCreditCount, got)
	}
}

func TestNewRateLimitedErrorSaysHowLongToWait(t *testing.T) {
	ctx, info := testutil.NewServerContext(t.Context())
	err := NewRateLimitedError(ctx, 1500*time.Millisecond)

	if err.Code() != connect.CodeResourceExhausted {
		t.Fatalf("Code() = %v, want %v", err.Code(), connect.CodeResourceExhausted)
	}
	// Rounded up, so a caller who waits exactly what they were told is past the
	// window rather than back inside it.
	if got := info.ResponseHeader().Get("Retry-After"); got != "2" {
		t.Fatalf("Retry-After = %q, want 2 seconds", got)
	}
}

// A refusal that has no window left to report says only that the caller is out
// of allowance, rather than telling them to come back in no time at all.
func TestNewRateLimitedErrorOmitsAnEmptyWait(t *testing.T) {
	ctx, info := testutil.NewServerContext(t.Context())
	if err := NewRateLimitedError(ctx, 0); err.Code() != connect.CodeResourceExhausted {
		t.Fatalf("Code() = %v, want %v", err.Code(), connect.CodeResourceExhausted)
	}

	if got := info.ResponseHeader().Get("Retry-After"); got != "" {
		t.Fatalf("Retry-After = %q, want it unset", got)
	}
}

func TestDecodePageToken(t *testing.T) {
	at := time.Date(2026, time.March, 18, 9, 0, 0, 0, time.UTC)
	id := uuid.MustParse("019d008d-184d-7d31-a78a-89728a746e38")
	list := pagination.NewListKey("created_at_desc").Value("status", "hidden")
	other := pagination.NewListKey("created_at_desc").Value("status", "visible")

	for name, tc := range map[string]struct {
		token         string
		wantDirection pagination.Direction
		wantKeys      pagination.TimeUUIDKeys
		wantErr       string
	}{
		"no token":       {},
		"a boundary":     {token: list.EncodeTimeUUID(pagination.Backward, at, id), wantDirection: pagination.Backward, wantKeys: pagination.TimeUUIDKeys{Time: at, ID: id, Valid: true}},
		"not a token":    {token: "not-a-token", wantErr: "invalid_argument: token is invalid"},
		"broken keys":    {token: list.Encode(pagination.Forward, "not-a-time", id.String()), wantErr: "invalid_argument: token is invalid"},
		"another filter": {token: other.EncodeTimeUUID(pagination.Forward, at, id), wantErr: "invalid_argument: token is invalid"},
	} {
		t.Run(name, func(t *testing.T) {
			cursor, keys, err := DecodePageToken(tc.token, list.DecodeTimeUUID)
			if tc.wantErr != "" {
				if err == nil || err.Error() != tc.wantErr {
					t.Fatalf("error = %v, want %q", err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("DecodePageToken: %v", err)
			}
			if cursor.Direction != tc.wantDirection || keys != tc.wantKeys {
				t.Fatalf("DecodePageToken() = %q %+v, want %q %+v", cursor.Direction, keys, tc.wantDirection, tc.wantKeys)
			}
		})
	}
}
