package imageserver

import (
	"cmp"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"github.com/publira/publira/server/internal/imageprocessor"
)

const (
	formatAVIF = "image/avif"
	formatGIF  = "image/gif"
	formatJPEG = "image/jpeg"
	formatPNG  = "image/png"
	formatWebP = "image/webp"
)

// conversionRequest restates r as the conversion the image processing service
// makes for it, and nothing else: the Accept header names only the formats it
// may be made in, in the order they are tried, and the query holds only the
// transform that is applied, each value spelled one way. The cache key is taken
// from this request, so two requests answered with the same bytes share one
// entry however their Accept and query were spelled.
//
// contentType is the original's type as the database has it, empty when only
// the object store knows it.
//
// With puzzle, the rendition is to be cut into tiles, which is a conversion at any
// size: the original is whole.
//
// A w or h no conversion could answer is refused with 400, before the original
// is read.
func conversionRequest(r *http.Request, contentType string, puzzle bool) (*http.Request, error) {
	q := r.URL.Query()
	width, height, err := resizeDimensions(q)
	if err != nil {
		return nil, err
	}
	contentType = strings.TrimSpace(contentType)
	formats := candidateFormats(r.Header.Get("Accept"), contentType, puzzle || width > 0 || height > 0)
	out := url.Values{}
	// An original passed through as it is gets neither a resize nor a quality,
	// so the transform it asked for names no rendition.
	if len(formats) > 0 {
		setBox(out, width, height)
		if quality := qualityFor(q["q"], formats); quality != "" {
			out.Set("q", quality)
		}
		if puzzle {
			out.Set(puzzleParam, strconv.Itoa(imageprocessor.PuzzleVersion))
		}
	}
	if len(formats) == 0 && contentType == formatAVIF {
		// It is passed through for this client because its Accept names AVIF.
		// processorRequest looks at the Accept again, and has an AVIF converted for
		// one that does not.
		formats = []string{formatAVIF}
	}
	return restated(r, out, formats), nil
}

// restated is r with query in place of its own, accepting formats alone.
func restated(r *http.Request, query url.Values, formats []string) *http.Request {
	u := *r.URL
	u.RawQuery = query.Encode()
	conv := r.Clone(r.Context())
	conv.URL = &u
	if len(formats) > 0 {
		conv.Header.Set("Accept", strings.Join(formats, ","))
	} else {
		conv.Header.Del("Accept")
	}
	return conv
}

// setBox states the box an image is scaled down to, a zero side of which is
// unbounded.
//
// Every resize is a scale-down, whatever fit was named. A fit that enlarges
// would turn a 512px logo asked for at w=16000&h=16000 into a 256-megapixel
// conversion, while scale-down never answers with more than the original, and it
// is the fit the web apps and the viewer ask for.
func setBox(query url.Values, width, height int) {
	if width > 0 || height > 0 {
		query.Set("fit", resizeFitScaleDown)
	}
	if width > 0 {
		query.Set("w", strconv.Itoa(width))
	}
	if height > 0 {
		query.Set("h", strconv.Itoa(height))
	}
}

func resizeDimensions(q url.Values) (width, height int, err error) {
	if width, err = resizeDimension(q, "w"); err != nil {
		return 0, 0, err
	}
	if height, err = resizeDimension(q, "h"); err != nil {
		return 0, 0, err
	}
	return width, height, nil
}

// resizeDimension reads w or h: absent is 0, and anything but a positive integer
// no larger than maxResizeDimension is refused.
func resizeDimension(q url.Values, name string) (int, error) {
	raw := q.Get(name)
	if raw == "" {
		return 0, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n <= 0 || n > maxResizeDimension {
		return 0, fmt.Errorf("invalid value for parameter %q: must be a positive integer no larger than %d", name, maxResizeDimension)
	}
	return n, nil
}

// candidateFormats lists the formats an original of contentType may be converted
// into for accept, in the order they are tried: the first Accept entry that
// starts with image/avif or image/webp, by one rule for every original. An empty
// list is the original passed through as it is.
//
// An Accept that names neither gets a JPEG or a PNG, which every client shows,
// when the request asks for a smaller size: scaled says that it does. So does a
// WebP get converted only then, since converting it makes it no smaller. An AVIF
// is converted at any size for an Accept that does not name it, whose client may
// not show it, and only for a smaller size for one that does.
//
// AVIF is followed by WebP when accept names it after AVIF and the original is
// not known to be a JPEG: the service refuses an AVIF of a very large image with
// transparency, and the one of the previous release makes an AVIF of a JPEG
// alone. JPEG and PNG are both listed for a WebP or an AVIF, whose transparency
// decides between them. With contentType unknown, the list holds every format
// that one of the types the object store may report is converted into.
func candidateFormats(accept, contentType string, scaled bool) []string {
	named := namedFormats(accept)
	switch contentType {
	case "":
		if len(named) > 0 {
			return named
		}
		return []string{formatJPEG, formatPNG}
	case formatJPEG, formatPNG, formatGIF:
	case formatWebP:
		if !scaled {
			return nil
		}
	case formatAVIF:
		if !slices.Contains(named, formatAVIF) {
			scaled = true
		} else if !scaled {
			return nil
		}
	default:
		return nil
	}
	switch {
	case len(named) > 0 && (named[0] == formatWebP || contentType == formatJPEG):
		return named[:1]
	case len(named) > 0 || !scaled:
		return named
	}
	switch contentType {
	case formatJPEG:
		return []string{formatJPEG}
	case formatPNG, formatGIF:
		return []string{formatPNG}
	default:
		return []string{formatJPEG, formatPNG}
	}
}

// namedFormats lists AVIF and WebP as far as accept names them, in its order.
func namedFormats(accept string) []string {
	var named []string
	for entry := range strings.SplitSeq(accept, ",") {
		entry = strings.TrimSpace(entry)
		for _, format := range []string{formatAVIF, formatWebP} {
			if strings.HasPrefix(entry, format) && !slices.Contains(named, format) {
				named = append(named, format)
			}
		}
	}
	return named
}

// nextFormat is r, which conversionRequest made, for the WebP it names after
// AVIF, spelled as that of a client which names WebP alone. It is nil when r
// names no other format.
func nextFormat(r *http.Request) *http.Request {
	if r.Header.Get("Accept") != formatAVIF+","+formatWebP {
		return nil
	}
	formats := []string{formatWebP}
	q := r.URL.Query()
	quality := qualityFor(q["q"], formats)
	q.Del("q")
	if quality != "" {
		q.Set("q", quality)
	}
	return restated(r, q, formats)
}

// qualityFor restates the q values of a request as the quality each of formats
// is encoded at, as format:quality pairs, or "" when none is named and the
// default of each format applies.
//
// A bare number is the quality of every format, and a webp:N, avif:N, or jpeg:N
// that format's own, the latter winning. Each is clamped to 1-100, and one that
// cannot be read is skipped. A PNG has no quality.
func qualityFor(values []string, formats []string) string {
	universal, own := 0, map[string]int{}
	for _, value := range values {
		for token := range strings.SplitSeq(value, ",") {
			name, raw, scoped := strings.Cut(strings.TrimSpace(token), ":")
			if !scoped {
				raw = name
			}
			n, err := strconv.Atoi(strings.TrimSpace(raw))
			if err != nil {
				continue
			}
			n = min(max(n, 1), 100)
			if scoped {
				own[strings.ToLower(strings.TrimSpace(name))] = n
			} else {
				universal = n
			}
		}
	}

	pairs := make([]string, 0, len(formats))
	for _, format := range formats {
		if format == formatPNG {
			continue
		}
		name := strings.TrimPrefix(format, "image/")
		if n := cmp.Or(own[name], universal); n > 0 {
			pairs = append(pairs, name+":"+strconv.Itoa(n))
		}
	}
	return strings.Join(pairs, ",")
}
