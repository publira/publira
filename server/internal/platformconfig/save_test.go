package platformconfig

import (
	"errors"
	"maps"
	"slices"
	"strings"
	"testing"

	"github.com/publira/publira/server/internal/fielderr"
	localegen "github.com/publira/publira/server/internal/locale/gen"
)

func TestValidateReadsTheDefaultCurrencyAsAnISOCode(t *testing.T) {
	for _, tc := range []struct {
		name  string
		given string
		want  string
	}{
		{name: "blank keeps the stored one", given: "  ", want: ""},
		{name: "lower case", given: "eur", want: "EUR"},
		{name: "surrounding space", given: " JPY ", want: "JPY"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en", DefaultCurrency: tc.given}.Validate()
			if err != nil {
				t.Fatalf("Validate(%q) error = %v", tc.given, err)
			}
			if got.DefaultCurrency != tc.want {
				t.Fatalf("Validate(%q) currency = %q, want %q", tc.given, got.DefaultCurrency, tc.want)
			}
		})
	}
}

// currentISO4217Codes is ISO 4217 List One as the maintenance agency
// published it on 2026-09-17, funds and precious metals included.
var currentISO4217Codes = strings.Fields(`
	AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BOV BRL
	BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CLF CLP CNY COP COU CRC CUP CVE CZK
	DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD
	HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD
	KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK
	MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR
	RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL
	THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD USN UYI UYU UYW UZS VED VES
	VND VUV WST XAD XAF XAG XAU XBA XBB XBC XBD XCD XCG XDR XOF XPD XPF XPT XSU
	XTS XUA XXX YER ZAR ZMW ZWG
`)

// Every currency the compiled price formats carry is saved: the Platform
// Console offers the currencies of the runtime the tables are generated from,
// so a refusal would turn away a currency the operator was given to choose.
func TestValidateAcceptsEveryCompiledCurrency(t *testing.T) {
	for _, code := range slices.Sorted(maps.Keys(localegen.CurrencyDigits)) {
		if codesThatAreNotCurrencies[code] {
			continue
		}
		t.Run(code, func(t *testing.T) {
			got, err := SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en", DefaultCurrency: code}.Validate()
			if err != nil {
				t.Fatalf("SaveParams.Validate(%q) error = %v", code, err)
			}
			if got.DefaultCurrency != code {
				t.Fatalf("SaveParams.Validate(%q) currency = %q, want %q", code, got.DefaultCurrency, code)
			}
			initial, err := InitialParams{DefaultLocale: "en", DefaultCurrency: strings.ToLower(code)}.Validate()
			if err != nil {
				t.Fatalf("InitialParams.Validate(%q) error = %v", strings.ToLower(code), err)
			}
			if initial.DefaultCurrency != code {
				t.Fatalf("InitialParams.Validate(%q) currency = %q, want %q", strings.ToLower(code), initial.DefaultCurrency, code)
			}
		})
	}
}

// A code no compiled price format carries is refused even when ISO 4217 has
// or had it: a withdrawn currency, or a current one the runtime the tables are
// generated from does not know yet. A price in it could be written neither in
// mail nor in a reader's data export.
func TestValidateRefusesACodeNoPriceCanBeFormattedIn(t *testing.T) {
	for _, code := range []string{"DEM", "FRF", "BYR", "VED"} {
		t.Run(code, func(t *testing.T) {
			if _, ok := localegen.CurrencyDigits[code]; ok {
				t.Fatalf("the compiled tables carry %s", code)
			}
			_, err := SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en", DefaultCurrency: code}.Validate()
			var invalid *fielderr.Invalid
			if !errors.As(err, &invalid) || invalid.Field != FieldDefaultCurrency {
				t.Fatalf("SaveParams.Validate(%q) error = %v, want an invalid %s", code, err, FieldDefaultCurrency)
			}
			_, err = InitialParams{DefaultLocale: "en", DefaultCurrency: strings.ToLower(code)}.Validate()
			if !errors.As(err, &invalid) || invalid.Field != FieldDefaultCurrency {
				t.Fatalf("InitialParams.Validate(%q) error = %v, want an invalid %s", strings.ToLower(code), err, FieldDefaultCurrency)
			}
		})
	}
}

// Three letters that name no currency are refused, not only a value of
// another length: a mistyped code would otherwise be saved, and a tenant that
// sells in it would lock it in place.
func TestValidateRefusesACodeNoCurrencyHas(t *testing.T) {
	for _, given := range []string{"ABC", "USX", "EURO", "US", "U$D"} {
		t.Run(given, func(t *testing.T) {
			_, err := SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en", DefaultCurrency: given}.Validate()
			var invalid *fielderr.Invalid
			if !errors.As(err, &invalid) || invalid.Field != FieldDefaultCurrency {
				t.Fatalf("Validate(%q) error = %v, want an invalid %s", given, err, FieldDefaultCurrency)
			}
		})
	}
}

// An ISO 4217 code that is not a currency is refused, in either case: no
// price can be charged in it, and a tenant that sells in it would lock it in
// place as a typo would be.
func TestValidateRefusesACodeThatIsNotACurrency(t *testing.T) {
	for _, code := range []string{
		"XXX", "XTS", "XAG", "XAU", "XPD", "XPT", "XBA", "XBB", "XBC", "XBD",
		"XAD", "XDR", "XSU", "XUA", "BOV", "CHE", "CHW", "CLF", "COU", "MXV",
		"USN", "UYI", "UYW",
	} {
		t.Run(code, func(t *testing.T) {
			if !slices.Contains(currentISO4217Codes, code) {
				t.Fatalf("%s is not a current ISO 4217 code", code)
			}
			_, err := SaveParams{DefaultTimezone: "UTC", DefaultLocale: "en", DefaultCurrency: code}.Validate()
			var invalid *fielderr.Invalid
			if !errors.As(err, &invalid) || invalid.Field != FieldDefaultCurrency {
				t.Fatalf("SaveParams.Validate(%q) error = %v, want an invalid %s", code, err, FieldDefaultCurrency)
			}
			_, err = InitialParams{DefaultLocale: "en", DefaultCurrency: strings.ToLower(code)}.Validate()
			if !errors.As(err, &invalid) || invalid.Field != FieldDefaultCurrency {
				t.Fatalf("InitialParams.Validate(%q) error = %v, want an invalid %s", strings.ToLower(code), err, FieldDefaultCurrency)
			}
		})
	}
}

func TestInitialValidateReadsTheDefaultTimezone(t *testing.T) {
	for _, tc := range []struct {
		name  string
		given string
		want  string
	}{
		{name: "blank keeps the stored one", given: "  ", want: ""},
		{name: "surrounding space", given: " America/Los_Angeles ", want: "America/Los_Angeles"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := InitialParams{DefaultLocale: "en", DefaultTimezone: tc.given}.Validate()
			if err != nil {
				t.Fatalf("Validate(%q) error = %v", tc.given, err)
			}
			if got.DefaultTimezone != tc.want {
				t.Fatalf("Validate(%q) time zone = %q, want %q", tc.given, got.DefaultTimezone, tc.want)
			}
		})
	}
}

func TestInitialValidateRefusesANameNoZoneHas(t *testing.T) {
	for _, given := range []string{"Mars/Olympus_Mons", "Local", "+09:00"} {
		t.Run(given, func(t *testing.T) {
			_, err := InitialParams{DefaultLocale: "en", DefaultTimezone: given}.Validate()
			var invalid *fielderr.Invalid
			if !errors.As(err, &invalid) || invalid.Field != FieldDefaultTimezone {
				t.Fatalf("Validate(%q) error = %v, want an invalid %s", given, err, FieldDefaultTimezone)
			}
		})
	}
}
