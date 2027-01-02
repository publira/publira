// Package platformconfig reads the platform-wide settings kept in the
// platform_config singleton row.
package platformconfig

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"sync"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/locale"
	"github.com/publira/publira/server/internal/tenanttz"
)

// DefaultCurrency is the currency of a platform that has saved no settings,
// and the one platform_config.default_currency starts on, as tenanttz.Default
// is for the time zone.
const DefaultCurrency = "USD"

// CurrencyQuerier reads the one column of the settings row the tenant-facing
// roles may read.
type CurrencyQuerier interface {
	GetPlatformDefaultCurrency(ctx context.Context) (string, error)
}

// Currency returns the currency of every tenant that has saved no payment
// settings of its own: the platform's, or [DefaultCurrency] while it has
// saved no settings. Unlike the time zone, a row that cannot be read is an
// error rather than the constant, since a price read in the wrong currency is
// charged at the wrong amount.
func Currency(ctx context.Context, q CurrencyQuerier) (string, error) {
	currency, err := q.GetPlatformDefaultCurrency(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return DefaultCurrency, nil
	}
	if err != nil {
		return "", fmt.Errorf("read platform default currency: %w", err)
	}
	return currency, nil
}

// Querier is the minimal DB interface required to read the settings row.
type Querier interface {
	GetPlatformConfig(ctx context.Context) (dbmodels.PlatformConfig, error)
}

// Defaults returns the platform-wide default time zone and locale from a
// single read of the settings row.
//
// The two halves fail differently on purpose. A missing or unreadable row
// (fresh install, DB hiccup) still yields tenanttz.Default, because a
// timestamp shown in the wrong zone is off by hours and stays legible. The
// locale has no such constant: the returned error is the only answer for a row
// that cannot be read or names no supported locale, so callers report the
// failure instead of rendering in a language nobody chose.
func Defaults(ctx context.Context, q Querier) (timezone, defaultLocale string, err error) {
	config, err := q.GetPlatformConfig(ctx)
	if err != nil {
		return tenanttz.Default, "", fmt.Errorf("read platform config: %w", err)
	}
	return defaultsOf(config)
}

// defaultsOf answers the default time zone and locale config stores, as
// [Defaults] does.
func defaultsOf(config dbmodels.PlatformConfig) (timezone, defaultLocale string, err error) {
	timezone = tenanttz.Default
	if trimmed := strings.TrimSpace(config.DefaultTimezone); trimmed != "" {
		timezone = trimmed
	}
	defaultLocale, err = locale.Resolve(config.DefaultLocale)
	if err != nil {
		return timezone, "", err
	}
	return timezone, defaultLocale, nil
}

// Mail is what the mail to the platform's operators takes from the settings
// row.
type Mail struct {
	Locale   string
	TimeZone string
	// ConsoleName is the name the mail calls the Platform Console by, and
	// empty while none is saved.
	ConsoleName string
}

// MailSettings reads [Mail] in one read of the settings row, failing where
// [Defaults] does.
func MailSettings(ctx context.Context, q Querier) (Mail, error) {
	config, err := q.GetPlatformConfig(ctx)
	if err != nil {
		return Mail{}, fmt.Errorf("read platform config: %w", err)
	}
	timezone, defaultLocale, err := defaultsOf(config)
	if err != nil {
		return Mail{}, err
	}
	return Mail{Locale: defaultLocale, TimeZone: timezone, ConsoleName: config.ConsoleName.String}, nil
}

// DefaultTimeZone returns the platform-wide default IANA time zone. The
// singleton row is the source of truth; a missing or unreadable row (fresh
// install, DB hiccup) falls back to tenanttz.Default so callers always get a
// usable zone instead of an unset state.
func DefaultTimeZone(ctx context.Context, q Querier) string {
	timezone, _, _ := Defaults(ctx, q)
	return timezone
}

// DefaultLocale returns the platform-wide default UI locale, or an error when
// the settings row cannot be read or names no supported locale.
func DefaultLocale(ctx context.Context, q Querier) (string, error) {
	_, defaultLocale, err := Defaults(ctx, q)
	return defaultLocale, err
}

// DefaultTimeZoneFunc returns a lazy accessor for DefaultTimeZone. Read paths
// use it as the fallback of tenanttz.Resolve, where the platform default is
// only consulted for a tenant row that has no usable time zone of its own: the
// settings row is then read at most once, and only when that actually happens.
func DefaultTimeZoneFunc(ctx context.Context, q Querier) func() string {
	var (
		once     sync.Once
		timezone string
	)
	return func() string {
		once.Do(func() {
			timezone = DefaultTimeZone(ctx, q)
		})
		return timezone
	}
}
