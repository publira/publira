package secretenv

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const name = "PUBLIRA_TEST_SECRET"

func writeSecret(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "secret")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestLookupReadsTheFile(t *testing.T) {
	t.Setenv(name, "")
	// The line break an editor or `echo` ends the file with is not part of the
	// secret.
	t.Setenv(name+FileSuffix, writeSecret(t, "from-the-file\n"))
	got, err := Lookup(name)
	if err != nil {
		t.Fatalf("Lookup: %v", err)
	}
	if got != "from-the-file" {
		t.Fatalf("Lookup = %q, want from-the-file", got)
	}
}

func TestLookupReadsTheVariable(t *testing.T) {
	t.Setenv(name, "  from-the-variable  ")
	t.Setenv(name+FileSuffix, "")
	got, err := Lookup(name)
	if err != nil {
		t.Fatalf("Lookup: %v", err)
	}
	if got != "from-the-variable" {
		t.Fatalf("Lookup = %q, want from-the-variable", got)
	}
}

func TestLookupWithNeitherIsEmpty(t *testing.T) {
	t.Setenv(name, "")
	t.Setenv(name+FileSuffix, "")
	got, err := Lookup(name)
	if err != nil {
		t.Fatalf("Lookup: %v", err)
	}
	if got != "" {
		t.Fatalf("Lookup = %q, want empty", got)
	}
}

func TestLookupRefusesBoth(t *testing.T) {
	t.Setenv(name, "from-the-variable")
	t.Setenv(name+FileSuffix, writeSecret(t, "from-the-file"))
	_, err := Lookup(name)
	if err == nil {
		t.Fatal("Lookup with both set succeeded, want an error")
	}
	for _, leaked := range []string{"from-the-variable", "from-the-file"} {
		if strings.Contains(err.Error(), leaked) {
			t.Fatalf("error %q quotes the secret", err)
		}
	}
	if !strings.Contains(err.Error(), name+FileSuffix) {
		t.Fatalf("error %q does not name %s", err, name+FileSuffix)
	}
}

func TestLookupRefusesAMissingFile(t *testing.T) {
	t.Setenv(name, "")
	t.Setenv(name+FileSuffix, filepath.Join(t.TempDir(), "absent"))
	if _, err := Lookup(name); err == nil {
		t.Fatal("Lookup of a missing file succeeded, want an error")
	} else if !strings.Contains(err.Error(), name+FileSuffix) {
		t.Fatalf("error %q does not name %s", err, name+FileSuffix)
	}
}

func TestLookupRefusesAnUnreadableFileWithoutQuotingIt(t *testing.T) {
	path := writeSecret(t, "do-not-print-me")
	if err := os.Chmod(path, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := os.ReadFile(path); err == nil {
		t.Skip("this user reads a file whatever its mode, as root does")
	}
	t.Setenv(name, "")
	t.Setenv(name+FileSuffix, path)
	_, err := Lookup(name)
	if err == nil {
		t.Fatal("Lookup of an unreadable file succeeded, want an error")
	}
	if strings.Contains(err.Error(), "do-not-print-me") {
		t.Fatalf("error %q quotes the secret", err)
	}
	if !strings.Contains(err.Error(), name+FileSuffix) {
		t.Fatalf("error %q does not name %s", err, name+FileSuffix)
	}
}
