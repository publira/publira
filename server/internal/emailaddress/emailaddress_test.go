package emailaddress

import "testing"

func TestCanonical(t *testing.T) {
	cases := []struct {
		name    string
		address string
		want    string
	}{
		{name: "plain address", address: "john@example.com", want: "john@example.com"},
		{name: "tag dropped", address: "john+news@example.com", want: "john@example.com"},
		{name: "case folded", address: "John+News@Example.COM", want: "john@example.com"},
		{name: "everything after the first plus dropped", address: "john+a+b@example.com", want: "john@example.com"},
		{name: "local part that is only a tag", address: "+news@example.com", want: "@example.com"},
		{name: "plus in the domain kept", address: "john@ex+ample.com", want: "john@ex+ample.com"},
		{name: "dots kept", address: "j.o.h.n@example.com", want: "j.o.h.n@example.com"},
		{name: "non-ASCII case folded", address: "ÉMILE+x@MÜNCHEN.de", want: "émile@münchen.de"},
		{name: "no at sign", address: "John+news", want: "john+news"},
		{name: "the domain follows the last at sign", address: `"a@b"+x@Example.com`, want: `"a@b"@example.com`},
		{name: "a tag before an at sign of the local part", address: "a+b@c@Example.com", want: "a@example.com"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := Canonical(tc.address); got != tc.want {
				t.Errorf("Canonical(%q) = %q, want %q", tc.address, got, tc.want)
			}
		})
	}
}

func TestNormalize(t *testing.T) {
	cases := []struct {
		name    string
		address string
		want    string
	}{
		{name: "already normalized", address: "john@example.com", want: "john@example.com"},
		{name: "case folded, local part included", address: "John.Doe@Example.COM", want: "john.doe@example.com"},
		{name: "space around trimmed", address: "  john@example.com\t", want: "john@example.com"},
		{name: "tag kept", address: "John+News@Example.com", want: "john+news@example.com"},
		{name: "non-ASCII case folded", address: "ÉMILE@MÜNCHEN.de", want: "émile@münchen.de"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := Normalize(tc.address); got != tc.want {
				t.Errorf("Normalize(%q) = %q, want %q", tc.address, got, tc.want)
			}
		})
	}
}

func TestParse(t *testing.T) {
	cases := []struct {
		name    string
		raw     string
		want    string
		wantErr bool
	}{
		{name: "bare address", raw: "john@example.com", want: "john@example.com"},
		{name: "space around trimmed", raw: "  john@example.com\t", want: "john@example.com"},
		{name: "display name dropped", raw: "John <john@example.com>", want: "john@example.com"},
		{name: "quoted display name dropped", raw: `"Doe, John" <john@example.com>`, want: "john@example.com"},
		{name: "angle brackets alone dropped", raw: "<john@example.com>", want: "john@example.com"},
		{name: "comment dropped", raw: "john@example.com (John)", want: "john@example.com"},
		{name: "case kept", raw: "John <John.Doe@Example.com>", want: "John.Doe@Example.com"},
		{name: "quoted local part keeps its quotes", raw: `"a b"@example.com`, want: `"a b"@example.com`},
		{name: "quoted local part with an at sign keeps its quotes", raw: `John <"a@b"@example.com>`, want: `"a@b"@example.com`},
		{name: "quotes a local part does not need dropped", raw: `"john"@example.com`, want: "john@example.com"},
		{name: "non-ASCII local part left bare", raw: "Émile <émile@münchen.de>", want: "émile@münchen.de"},
		{name: "domain literal kept", raw: "john@[192.0.2.1]", want: "john@[192.0.2.1]"},
		{name: "empty", raw: "", wantErr: true},
		{name: "blank", raw: "   ", wantErr: true},
		{name: "no at sign", raw: "john", wantErr: true},
		{name: "display name alone", raw: "John <>", wantErr: true},
		{name: "two addresses", raw: "john@example.com, jane@example.com", wantErr: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := Parse(tc.raw)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("Parse(%q) = %q, want an error", tc.raw, got)
				}
				return
			}
			if err != nil {
				t.Fatalf("Parse(%q): %v", tc.raw, err)
			}
			if got != tc.want {
				t.Errorf("Parse(%q) = %q, want %q", tc.raw, got, tc.want)
			}
			// A caller hands what Parse answered to another that parses it
			// again, as a test mail's recipient reaches the SMTP client.
			again, err := Parse(got)
			if err != nil {
				t.Fatalf("Parse(%q) again: %v", got, err)
			}
			if again != got {
				t.Errorf("Parse(%q) again = %q, want it unchanged", got, again)
			}
		})
	}
}
