package imageserver

import (
	"cmp"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

const (
	formatAVIF = "image/avif"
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
	formats := candidateFormats(r.Header.Get("Accept"), strings.TrimSpace(contentType), width > 0 || height > 0)
	out := url.Values{}
	// An original passed through as it is gets neither a resize nor a quality,
	// so the transform it asked for names no rendition.
	if len(formats) > 0 {
		setBox(out, width, height)
		if quality := qualityFor(q["q"], formats); quality != "" {
			out.Set("q", quality)
		}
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
// starts with image/avif or image/webp, and never AVIF for anything but a JPEG.
// An empty list is the original passed through as it is.
//
// An Accept that names neither gets a JPEG or a PNG, which every client shows,
// when the request asks for a smaller size: scaled says that it does. So does a
// WebP get converted only then, since converting it makes it no smaller.
//
// With contentType known the list holds at most one format, and both JPEG and
// PNG for a WebP, whose transparency decides between them. With it unknown, AVIF
// named before WebP lists both, since which one applies depends on the type the
// object store reports.
func candidateFormats(accept, contentType string, scaled bool) []string {
	avifAllowed := true
	switch contentType {
	case "", formatJPEG:
	case formatPNG, "image/gif":
		avifAllowed = false
	case formatWebP:
		if !scaled {
			return nil
		}
		avifAllowed = false
	default:
		return nil
	}
	var formats []string
	namesAVIF := false
	for entry := range strings.SplitSeq(accept, ",") {
		entry = strings.TrimSpace(entry)
		switch {
		case strings.HasPrefix(entry, formatAVIF):
			namesAVIF = true
			if !avifAllowed {
				continue
			}
			if contentType != "" {
				return []string{formatAVIF}
			}
			if len(formats) == 0 {
				formats = append(formats, formatAVIF)
			}
		case strings.HasPrefix(entry, formatWebP):
			return append(formats, formatWebP)
		}
	}
	if namesAVIF || !scaled {
		return formats
	}
	switch contentType {
	case formatJPEG, formatPNG:
		return []string{contentType}
	case "image/gif":
		return nil
	default:
		return []string{formatJPEG, formatPNG}
	}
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
