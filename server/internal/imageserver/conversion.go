package imageserver

import (
	"cmp"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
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
// A w or h no conversion could answer is refused with 400, before the original
// is read.
func conversionRequest(r *http.Request, contentType string) (*http.Request, error) {
	q := r.URL.Query()
	width, height, err := resizeDimensions(q)
	if err != nil {
		return nil, err
	}
	contentType = strings.TrimSpace(contentType)
	formats := candidateFormats(r.Header.Get("Accept"), contentType, width > 0 || height > 0)
	out := url.Values{}
	// An original passed through as it is gets neither a resize nor a quality,
	// so the transform it asked for names no rendition.
	if len(formats) > 0 {
		setBox(out, width, height)
		if quality := qualityFor(q["q"], formats); quality != "" {
			out.Set("q", quality)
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
// starts with image/avif or image/webp, and never AVIF for anything but a JPEG or
// an AVIF. An empty list is the original passed through as it is.
//
// An Accept that names neither gets a JPEG or a PNG, which every client shows,
// when the request asks for a smaller size: scaled says that it does. So does a
// WebP get converted only then, since converting it makes it no smaller. An AVIF
// is converted at any size for an Accept that does not name it, whose client may
// not show it, and only for a smaller size for one that does.
//
// With contentType known the list holds at most one format, and both JPEG and
// PNG for a WebP or an AVIF, whose transparency decides between them. With it
// unknown, the list holds every format that one of the types the object store may
// report is converted into.
func candidateFormats(accept, contentType string, scaled bool) []string {
	named := namedFormats(accept)
	namesAVIF := slices.Contains(named, formatAVIF)
	switch contentType {
	case "":
		if len(named) > 0 {
			return named
		}
		return []string{formatJPEG, formatPNG}
	case formatJPEG:
	case formatAVIF:
		if namesAVIF && !scaled {
			return nil
		}
		scaled = true
	case formatPNG, formatGIF, formatWebP:
		if contentType == formatWebP && !scaled {
			return nil
		}
		named = slices.DeleteFunc(named, func(format string) bool { return format == formatAVIF })
	default:
		return nil
	}
	switch {
	case len(named) > 0:
		return named[:1]
	case namesAVIF || !scaled:
		return nil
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
