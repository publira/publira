package platformapi

import (
	"bufio"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/auth"
)

var (
	protoServicePattern = regexp.MustCompile(`^service (\w+) \{`)
	protoRPCPattern     = regexp.MustCompile(`^\s*rpc (\w+)\(`)
	protoStepUpPattern  = regexp.MustCompile(`^\s*// Requires a recent re-authentication\.$`)
)

// stepUpProceduresInProto reads, from the proto sources, every
// publira.platform.v1 RPC whose comment says it requires a recent
// re-authentication.
func stepUpProceduresInProto(t *testing.T) []string {
	t.Helper()

	paths, err := filepath.Glob(filepath.Join("..", "..", "..", "proto", "publira", "platform", "v1", "*.proto"))
	if err != nil {
		t.Fatalf("glob the platform protos: %v", err)
	}
	var marked []string
	for _, path := range paths {
		file, err := os.Open(path)
		if err != nil {
			t.Fatalf("open %s: %v", path, err)
		}
		service, stepUp := "", false
		scanner := bufio.NewScanner(file)
		for scanner.Scan() {
			line := scanner.Text()
			if match := protoServicePattern.FindStringSubmatch(line); match != nil {
				service, stepUp = match[1], false
				continue
			}
			if protoStepUpPattern.MatchString(line) {
				stepUp = true
				continue
			}
			if match := protoRPCPattern.FindStringSubmatch(line); match != nil && service != "" {
				if stepUp {
					marked = append(marked, "/publira.platform.v1."+service+"/"+match[1])
				}
				stepUp = false
				continue
			}
			if !strings.HasPrefix(strings.TrimSpace(line), "//") {
				stepUp = false
			}
		}
		if err := scanner.Err(); err != nil {
			t.Fatalf("read %s: %v", path, err)
		}
		_ = file.Close()
	}
	slices.Sort(marked)
	return marked
}

// The procedures that ask for a step-up token are the ones whose proto
// comment says so, every one of them is a write an operator's session makes,
// and none of them is open to the service token, which no person types a
// password for.
func TestStepUpProceduresMatchTheirProtoComments(t *testing.T) {
	t.Parallel()

	listed := make([]string, 0, len(stepUpProcedures))
	for procedure := range stepUpProcedures {
		listed = append(listed, procedure)
	}
	slices.Sort(listed)
	if marked := stepUpProceduresInProto(t); len(marked) == 0 || !slices.Equal(listed, marked) {
		t.Fatalf("stepUpProcedures differs from the RPCs whose proto comment says \"Requires a recent re-authentication.\"\nlisted: %v\nproto:  %v", listed, marked)
	}

	for procedure, least := range stepUpProcedures {
		if platformProcedures[procedure] != platformWriteRole {
			t.Errorf("%s asks for a step-up but is not a platformWriteRole procedure", procedure)
		}
		if _, ok := serviceProcedures[procedure]; ok {
			t.Errorf("%s asks for a step-up and is open to the service token", procedure)
		}
		if least != auth.RolePlatformOperator && least != auth.RolePlatformSuperAdmin {
			t.Errorf("%s asks for a step-up from %q, which is no role that writes", procedure, least)
		}
	}
}

func TestPlatformRoleAtLeast(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		role, least string
		want        bool
	}{
		{auth.RolePlatformSuperAdmin, auth.RolePlatformSuperAdmin, true},
		{auth.RolePlatformSuperAdmin, auth.RolePlatformOperator, true},
		{auth.RolePlatformOperator, auth.RolePlatformOperator, true},
		{auth.RolePlatformOperator, auth.RolePlatformSuperAdmin, false},
		{auth.RolePlatformAuditor, auth.RolePlatformOperator, false},
		{auth.RolePlatformSuperAdmin, auth.RolePlatformAuditor, false},
	} {
		if got := platformRoleAtLeast(tc.role, tc.least); got != tc.want {
			t.Errorf("platformRoleAtLeast(%q, %q) = %v, want %v", tc.role, tc.least, got, tc.want)
		}
	}
}
