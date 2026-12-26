// Package apitime writes the timestamps the admin, platform, and public APIs
// answer with.
package apitime

import "time"

// Format writes t in RFC 3339, in UTC and to the second. pgx scans a
// timestamptz in the process's own time zone, so an instant formatted without
// the conversion would carry the offset of whatever host answered.
func Format(t time.Time) string {
	return t.UTC().Format(time.RFC3339)
}
