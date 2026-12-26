package platformapi

import (
	"slices"
	"strings"
	"testing"

	"google.golang.org/protobuf/reflect/protoreflect"

	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
)

// policyField resolves path from policy to the message holding the field and
// the field's descriptor.
func policyField(t *testing.T, policy *publirasplatformv1.PlatformPolicy, path string) (protoreflect.Message, protoreflect.FieldDescriptor) {
	t.Helper()
	message := policy.ProtoReflect()
	names := strings.Split(path, ".")
	for _, name := range names[:len(names)-1] {
		parent := message.Descriptor().Fields().ByName(protoreflect.Name(name))
		if parent == nil || parent.Message() == nil {
			t.Fatalf("%s: %s has no message field %s", path, message.Descriptor().FullName(), name)
		}
		message = message.Mutable(parent).Message()
	}
	field := message.Descriptor().Fields().ByName(protoreflect.Name(names[len(names)-1]))
	if field == nil {
		t.Fatalf("%s has no such field", path)
	}
	return message, field
}

func clearPolicyField(t *testing.T, policy *publirasplatformv1.PlatformPolicy, path string) {
	t.Helper()
	message, field := policyField(t, policy, path)
	message.Clear(field)
}

// copyPolicyField sets the field of to at path to the value from has.
func copyPolicyField(t *testing.T, to, from *publirasplatformv1.PlatformPolicy, path string) {
	t.Helper()
	target, field := policyField(t, to, path)
	source, _ := policyField(t, from, path)
	target.Set(field, source.Get(field))
}

// A field added to the policy without an entry in omittablePolicyFields is
// refused, or switched off when it is a plain bool, by the save of a console
// that predates it.
func TestEveryPolicyFieldAddedLaterIsOmittable(t *testing.T) {
	t.Parallel()

	// The fields every console that saves the policy has sent.
	required := []string{
		"mfa_required_for_tenant_admin",
		"password_verification",
		"mail_requests_per_address",
		"mail_requests_per_source",
		"community_limit_defaults.comment_post",
		"community_limit_defaults.comment_report",
		"community_limit_defaults.duplicate_comment_window_minutes",
		"community_limit_defaults.episode_rating",
		"community_limit_defaults.contact_message_per_account",
		"community_limit_defaults.contact_message_per_client",
		"community_limit_defaults.viewer_preferences",
		"store_purchase_confirmation",
		"disposable_email_domains_url",
	}
	omittable := make([]string, 0, len(omittablePolicyFields))
	for _, field := range omittablePolicyFields {
		omittable = append(omittable, field.path)
	}

	var paths []string
	policy := (&publirasplatformv1.PlatformPolicy{}).ProtoReflect().Descriptor().Fields()
	for i := range policy.Len() {
		field := policy.Get(i)
		if field.Name() != "community_limit_defaults" {
			paths = append(paths, string(field.Name()))
			continue
		}
		community := field.Message().Fields()
		for j := range community.Len() {
			paths = append(paths, string(field.Name()+"."+community.Get(j).Name()))
		}
	}

	for _, path := range paths {
		if slices.Contains(required, path) == slices.Contains(omittable, path) {
			t.Errorf("%s has to be either in omittablePolicyFields or among the fields every console sends", path)
		}
	}
}
