// Package csvexport encodes the CSV files the consoles download. Every export
// goes through it, so they all open the same way in a spreadsheet: UTF-8 with
// a byte order mark, which is what makes Excel read the text as UTF-8, CRLF
// line endings, and RFC 4180 quoting.
package csvexport

import (
	"bytes"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/rpcerrors"
)

// MaxRows is the most rows one export reads. A handler reads its rows in one
// statement and holds them, and the file it writes from them, in memory at
// once, in the process that answers every other request, so the bound is what
// keeps an install's history from deciding how much one call allocates. A
// year of a busy tenant's audit log fits; a caller with more than this narrows
// what it asks for.
//
// A handler asks for one row more than this, so that it can tell a period
// that holds exactly MaxRows from one that holds more, and refuses the latter
// with TooManyRows before writing anything.
const MaxRows = 100_000

// TooManyRows is the refusal of an export that would hold more than maxRows
// rows: failed_precondition with ReasonExportTooLarge, and the bound in the
// max_rows metadata so a console can say how far to narrow it.
func TooManyRows(maxRows int) *connect.Error {
	return rpcerrors.NewErrorInfoErrorWithMetadata(connect.CodeFailedPrecondition,
		fmt.Errorf("the export would hold more than %d rows: narrow what it covers", maxRows),
		rpcerrors.ReasonExportTooLarge,
		map[string]string{"max_rows": strconv.Itoa(maxRows)})
}

// bom is the UTF-8 byte order mark.
const bom = "\xEF\xBB\xBF"

// Writer builds one CSV file in memory. It quotes fields itself rather than
// through encoding/csv, whose CRLF mode drops a lone \r and rewrites \n inside
// a field, so a field would no longer be the value it was given.
type Writer struct {
	buf bytes.Buffer
}

// New starts a file with its header row.
func New(header ...string) *Writer {
	w := &Writer{}
	w.buf.WriteString(bom)
	w.Row(header...)
	return w
}

// Row appends one record. A field a spreadsheet would read as a formula is
// written with a leading apostrophe, since the text can come from a less
// privileged account than the one opening the file.
func (w *Writer) Row(fields ...string) {
	for i, field := range fields {
		if i > 0 {
			w.buf.WriteByte(',')
		}
		field = neutralize(field)
		if !strings.ContainsAny(field, ",\"\r\n") {
			w.buf.WriteString(field)
			continue
		}
		w.buf.WriteByte('"')
		w.buf.WriteString(strings.ReplaceAll(field, `"`, `""`))
		w.buf.WriteByte('"')
	}
	w.buf.WriteString("\r\n")
}

// Bytes returns the file.
func (w *Writer) Bytes() []byte {
	return w.buf.Bytes()
}

// decimal matches a number written in decimal. It is narrower than what
// strconv.ParseFloat accepts: a spreadsheet reads Inf, NaN, and hexadecimal
// floats after a sign as formulas, not as numbers.
var decimal = regexp.MustCompile(`^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$`)

// neutralize leaves a decimal number as it is: a signed number is a value, not
// a formula.
func neutralize(field string) string {
	if field == "" || !strings.ContainsRune("=+-@\t\r", rune(field[0])) {
		return field
	}
	if decimal.MatchString(field) {
		return field
	}
	return "'" + field
}
