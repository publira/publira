// Package push delivers one message to one device through Firebase Cloud
// Messaging's HTTP v1 API.
//
// FCM carries both platforms: Firebase relays to APNs for iOS once the APNs
// auth key is uploaded to the project, so the server keeps one integration
// instead of two. The legacy server key is gone, so every send is
// OAuth2-authenticated with a service account.
package push

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
)

// Scope FCM's send endpoint is authorized with.
const messagingScope = "https://www.googleapis.com/auth/firebase.messaging"

const defaultEndpoint = "https://fcm.googleapis.com"

const defaultTimeout = 15 * time.Second

// ErrTokenGone reports a registration FCM will never accept again, whether a
// registration token or a Firebase Installation ID: the app was uninstalled,
// the registration was replaced, or it belongs to another Firebase project
// than the one the client sends as. The caller deletes it rather than
// retrying, because no later attempt can succeed.
var ErrTokenGone = errors.New("push: registration is no longer valid")

// TokenType is what a [Message]'s Token is, which decides the target field FCM
// is sent it in.
type TokenType int

const (
	// TokenTypeRegistrationToken is a registration token FCM handed the app,
	// sent as message.token. It is the zero value, so a Message that names no
	// type is sent the way every message was before FIDs.
	TokenTypeRegistrationToken TokenType = iota
	// TokenTypeInstallationID is the install's Firebase Installation ID (FID),
	// sent as message.fid. FCM deprecated message.token in favour of it and
	// accepts an FID there only for a transition period.
	TokenTypeInstallationID
)

// Config builds a [Client].
type Config struct {
	// ProjectID is the Firebase project the messages are sent to.
	ProjectID string
	// CredentialsJSON is the service account key the messages are sent as.
	CredentialsJSON []byte
	// Endpoint replaces the FCM host, which is how the tests point a client at
	// a local server. Empty uses the real one.
	Endpoint string
	// HTTPClient carries the send. Nil builds one holding the OAuth2 token
	// source, with a timeout that bounds a stalled request.
	HTTPClient *http.Client
}

// Message is one notification for one device.
//
// Title and Body are what the OS renders while the app is backgrounded or
// terminated; Data is what the app routes from once it is opened.
type Message struct {
	Token     string
	TokenType TokenType
	Title     string
	Body      string
	Data      map[string]string
}

// Client sends to FCM on behalf of one Firebase project.
type Client struct {
	projectID string
	endpoint  string
	http      *http.Client
}

// New returns a client for cfg. The credentials are checked with
// [ParseServiceAccount] before anything is built from them.
func New(ctx context.Context, cfg Config) (*Client, error) {
	projectID := strings.TrimSpace(cfg.ProjectID)
	if projectID == "" {
		return nil, errors.New("push: no FCM project id")
	}
	if _, err := ParseServiceAccount(cfg.CredentialsJSON); err != nil {
		return nil, err
	}

	httpClient := cfg.HTTPClient
	if httpClient == nil {
		jwtConfig, err := google.JWTConfigFromJSON(cfg.CredentialsJSON, messagingScope)
		if err != nil {
			return nil, fmt.Errorf("push: read FCM credentials: %w", err)
		}
		// The token exchange goes to Google's endpoint whatever the key file
		// names, so a key cannot aim the worker's signed assertion elsewhere.
		jwtConfig.TokenURL = google.JWTTokenURL
		tokenCtx := context.WithValue(context.WithoutCancel(ctx), oauth2.HTTPClient, &http.Client{Timeout: defaultTimeout})
		httpClient = oauth2.NewClient(tokenCtx, jwtConfig.TokenSource(tokenCtx))
		httpClient.Timeout = defaultTimeout
	}

	endpoint := strings.TrimRight(strings.TrimSpace(cfg.Endpoint), "/")
	if endpoint == "" {
		endpoint = defaultEndpoint
	}

	return &Client{projectID: projectID, endpoint: endpoint, http: httpClient}, nil
}

// ProjectID is the Firebase project this client sends to.
func (c *Client) ProjectID() string {
	if c == nil {
		return ""
	}
	return c.projectID
}

// Send delivers msg to one device.
//
// It returns [ErrTokenGone] for a registration FCM has answered it will never
// accept, and a plain error for everything else, which the caller retries.
func (c *Client) Send(ctx context.Context, msg Message) error {
	body, err := json.Marshal(sendRequest{Message: newFCMMessage(msg)})
	if err != nil {
		return fmt.Errorf("push: encode message: %w", err)
	}

	url := fmt.Sprintf("%s/v1/projects/%s/messages:send", c.endpoint, c.projectID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("push: build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")

	res, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("push: send: %w", err)
	}
	defer res.Body.Close() //nolint:errcheck

	// Bounded so a misrouted response cannot pull an unbounded body into the
	// worker; an FCM answer of either shape is far smaller than this.
	payload, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return fmt.Errorf("push: read response: %w", err)
	}
	if res.StatusCode >= 200 && res.StatusCode < 300 {
		return nil
	}
	return sendError(res.StatusCode, payload)
}

// targetFieldPaths are how FCM names the registration token and the Firebase
// Installation ID in a field violation, which is the only thing that tells an
// unusable registration apart from an unusable message. A message carries one
// of the two, so whichever is named is the one it was sent to.
var targetFieldPaths = map[string]bool{
	"message.token": true,
	"message.fid":   true,
}

// sendError turns an FCM error body into either [ErrTokenGone] or a retriable
// error.
//
// UNREGISTERED is a registration the app no longer holds, whichever target
// field named it: FCM's guide to managing registrations gives it for an
// invalid FID and an invalid registration token alike. SENDER_ID_MISMATCH is
// a registration another Firebase project issued, which is what every device
// still on an app build of the old project holds once a tenant moves its
// credentials to a new one; FCM ties a registration to the project that
// issued it, so this one refuses it on every attempt.
//
// INVALID_ARGUMENT is not, on its own: FCM answers with it for a malformed
// message as readily as for a malformed registration, and this message
// carries a title, a body, and a data block, so taking the bare status for the
// registration would let one unsendable episode delete every device of a
// tenant. It counts only when the error names the target field, which FCM
// reports in a google.rpc.BadRequest detail.
func sendError(statusCode int, payload []byte) error {
	var decoded errorResponse
	if err := json.Unmarshal(payload, &decoded); err != nil {
		return fmt.Errorf("push: HTTP %d: %s", statusCode, truncate(string(payload)))
	}

	code := decoded.Error.Status
	namesTarget := false
	for _, detail := range decoded.Error.Details {
		if strings.TrimSpace(detail.ErrorCode) != "" {
			code = detail.ErrorCode
		}
		for _, violation := range detail.FieldViolations {
			if targetFieldPaths[strings.TrimSpace(violation.Field)] {
				namesTarget = true
			}
		}
	}
	if code == "UNREGISTERED" || code == "SENDER_ID_MISMATCH" || (code == "INVALID_ARGUMENT" && namesTarget) {
		return fmt.Errorf("%w: %s", ErrTokenGone, code)
	}

	message := strings.TrimSpace(decoded.Error.Message)
	if message == "" {
		message = truncate(string(payload))
	}
	return fmt.Errorf("push: HTTP %d (%s): %s", statusCode, code, message)
}

func truncate(value string) string {
	const limit = 512
	if len(value) <= limit {
		return value
	}
	return value[:limit]
}

type sendRequest struct {
	Message fcmMessage `json:"message"`
}

// fcmMessage sets exactly one of Token and FID, the target FCM delivers to.
type fcmMessage struct {
	Token        string            `json:"token,omitempty"`
	FID          string            `json:"fid,omitempty"`
	Notification fcmNotification   `json:"notification"`
	Data         map[string]string `json:"data,omitempty"`
	Android      fcmAndroidConfig  `json:"android"`
	APNS         fcmAPNSConfig     `json:"apns"`
}

type fcmNotification struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

type fcmAndroidConfig struct {
	Priority     string                 `json:"priority"`
	Notification fcmAndroidNotification `json:"notification"`
}

type fcmAndroidNotification struct {
	// The launcher activity declares this action, which is how a tap on a
	// notification the OS drew reaches the Flutter app rather than only
	// resuming it.
	ClickAction string `json:"click_action"`
}

type fcmAPNSConfig struct {
	Headers map[string]string `json:"headers"`
	Payload fcmAPNSPayload    `json:"payload"`
}

type fcmAPNSPayload struct {
	APS fcmAPS `json:"aps"`
}

type fcmAPS struct {
	Sound string `json:"sound"`
}

// clickAction is the intent action firebase_messaging listens for, and the
// value mobile/android/app/src/main/AndroidManifest.xml declares.
const clickAction = "FLUTTER_NOTIFICATION_CLICK"

func newFCMMessage(msg Message) fcmMessage {
	message := fcmMessage{
		Notification: fcmNotification{Title: msg.Title, Body: msg.Body},
		Data:         msg.Data,
		Android: fcmAndroidConfig{
			Priority:     "high",
			Notification: fcmAndroidNotification{ClickAction: clickAction},
		},
		APNS: fcmAPNSConfig{
			// APNs drops a notification with no priority header for a device
			// that is asleep; 10 is "deliver now", which is what an alert the
			// reader is meant to see asks for.
			Headers: map[string]string{"apns-priority": "10"},
			Payload: fcmAPNSPayload{APS: fcmAPS{Sound: "default"}},
		},
	}
	if msg.TokenType == TokenTypeInstallationID {
		message.FID = msg.Token
	} else {
		message.Token = msg.Token
	}
	return message
}

// errorResponse is the google.rpc.Status body FCM answers an error with. The
// details array is heterogeneous — a google.firebase.fcm.v1.FcmError carries
// the messaging error code, a google.rpc.BadRequest the field violations — so
// one struct reads both and the caller looks at whichever is present.
type errorResponse struct {
	Error struct {
		Message string `json:"message"`
		Status  string `json:"status"`
		Details []struct {
			ErrorCode       string `json:"errorCode"`
			FieldViolations []struct {
				Field string `json:"field"`
			} `json:"fieldViolations"`
		} `json:"details"`
	} `json:"error"`
}
