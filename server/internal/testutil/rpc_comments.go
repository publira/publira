package testutil

import (
	"bufio"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	"github.com/publira/publira/server/internal/dbmigrate"
)

var (
	protoServicePattern = regexp.MustCompile(`^service (\w+) \{`)
	protoRPCPattern     = regexp.MustCompile(`^\s*rpc (\w+)\(`)
)

// RPCComments reads, from the proto sources, the comment over every RPC of the
// proto package pkg, such as publira.admin.v1, as its lines without their
// "//", keyed by procedure. The generated descriptors carry no comments, which
// is why the sources are read. The caller has to import the generated package,
// whose registered RPCs the ones read here are checked against.
func RPCComments(t *testing.T, pkg string) map[string][]string {
	t.Helper()

	migrations, err := dbmigrate.RepoDir()
	if err != nil {
		t.Fatalf("find the repository: %v", err)
	}
	root := filepath.Dir(filepath.Dir(migrations))
	paths, err := filepath.Glob(filepath.Join(root, "proto", filepath.Join(strings.Split(pkg, ".")...), "*.proto"))
	if err != nil {
		t.Fatalf("glob the protos of %s: %v", pkg, err)
	}

	comments := map[string][]string{}
	for _, path := range paths {
		readRPCComments(t, path, pkg, comments)
	}

	// The registry is what the server is generated from, so a proto the
	// scanner misreads shows up as a difference here.
	registered := registeredProcedures(pkg)
	if len(registered) == 0 {
		t.Fatalf("no RPC of %s is registered; import its generated package", pkg)
	}
	if read := slices.Sorted(maps.Keys(comments)); !slices.Equal(read, registered) {
		t.Fatalf("the RPCs read from the proto sources of %s differ from the registered ones\nread:       %v\nregistered: %v", pkg, read, registered)
	}
	return comments
}

func readRPCComments(t *testing.T, path, pkg string, comments map[string][]string) {
	t.Helper()

	file, err := os.Open(path)
	if err != nil {
		t.Fatalf("open %s: %v", path, err)
	}
	defer func() { _ = file.Close() }()

	service := ""
	var comment []string
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		line := scanner.Text()
		if text, ok := strings.CutPrefix(strings.TrimSpace(line), "//"); ok {
			comment = append(comment, strings.TrimSpace(text))
			continue
		}
		if match := protoServicePattern.FindStringSubmatch(line); match != nil {
			service = match[1]
		} else if match := protoRPCPattern.FindStringSubmatch(line); match != nil {
			comments["/"+pkg+"."+service+"/"+match[1]] = comment
		}
		comment = nil
	}
	if err := scanner.Err(); err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
}

func registeredProcedures(pkg string) []string {
	var procedures []string
	protoregistry.GlobalFiles.RangeFilesByPackage(protoreflect.FullName(pkg), func(file protoreflect.FileDescriptor) bool {
		services := file.Services()
		for i := range services.Len() {
			methods := services.Get(i).Methods()
			for j := range methods.Len() {
				method := methods.Get(j)
				procedures = append(procedures, "/"+string(method.Parent().FullName())+"/"+string(method.Name()))
			}
		}
		return true
	})
	slices.Sort(procedures)
	return procedures
}

// RPCCommentTrailers answers what the last line of every RPC's comment in pkg
// says after label, as "tenant_admin" for the label "Minimum role" and the
// line "Minimum role: tenant_admin.", keyed by procedure. An RPC whose comment
// does not end with such a line maps to "".
func RPCCommentTrailers(t *testing.T, pkg, label string) map[string]string {
	t.Helper()

	pattern := regexp.MustCompile(`^` + regexp.QuoteMeta(label) + `: (\w+)\.$`)
	trailers := map[string]string{}
	for procedure, comment := range RPCComments(t, pkg) {
		trailers[procedure] = ""
		if len(comment) == 0 {
			continue
		}
		if match := pattern.FindStringSubmatch(comment[len(comment)-1]); match != nil {
			trailers[procedure] = match[1]
		}
	}
	return trailers
}

// ProceduresCommented answers the RPCs of pkg whose comment has line as one of
// its lines, sorted.
func ProceduresCommented(t *testing.T, pkg, line string) []string {
	t.Helper()

	var procedures []string
	for procedure, comment := range RPCComments(t, pkg) {
		if slices.Contains(comment, line) {
			procedures = append(procedures, procedure)
		}
	}
	slices.Sort(procedures)
	return procedures
}
