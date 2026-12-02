package paymentprovider

import (
	"errors"
	"net/http"
	"testing"
)

func TestRefundRefusal(t *testing.T) {
	cases := []struct {
		name               string
		status             int
		credentialsRefused bool
		want               error
	}{
		{"a 401 refuses the credentials", http.StatusUnauthorized, false, ErrCredentialsRefused},
		{"a 403 refuses the credentials", http.StatusForbidden, false, ErrCredentialsRefused},
		{"an answer the provider says refuses the credentials does so whatever its status", http.StatusBadRequest, true, ErrCredentialsRefused},
		{"a 400 refuses the refund", http.StatusBadRequest, false, ErrRefundRefused},
		{"a 404 refuses the refund", http.StatusNotFound, false, ErrRefundRefused},
		{"a 409 refuses the refund", http.StatusConflict, false, ErrRefundRefused},
		{"a 408 is answered differently later", http.StatusRequestTimeout, false, nil},
		{"a 429 is answered differently later", http.StatusTooManyRequests, false, nil},
		{"a 500 is answered differently later", http.StatusInternalServerError, false, nil},
		{"a 503 is answered differently later", http.StatusServiceUnavailable, false, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := RefundRefusal(tc.status, tc.credentialsRefused); !errors.Is(got, tc.want) || (tc.want == nil && got != nil) {
				t.Fatalf("RefundRefusal(%d, %v) = %v, want %v", tc.status, tc.credentialsRefused, got, tc.want)
			}
		})
	}
}
