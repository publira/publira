package imageproc

import (
	"bytes"
	"net/http"
	"slices"
	"strings"
)

// Master is what is stored of an upload beside its variants when they do not
// hold its colours: an upload in HDR or with colours outside sRGB, with its bit
// depth, colour space, transfer function, and gain map, and none of its
// metadata. Only the image processing service makes one.
type Master struct {
	ContentType string
	// Extension is the file extension, such as ".jxl".
	Extension string
	// Data is the encoded image, upright and at the size of the upload.
	Data []byte
}

// MasterLabel takes the place of a variant's label in the key of a master.
const MasterLabel = "master"

var masterExtensions = map[string]string{
	"image/avif": ".avif",
	"image/jxl":  ".jxl",
	"image/png":  ".png",
}

// NewMaster names data, and answers false for a type no master is in.
func NewMaster(contentType string, data []byte) (*Master, bool) {
	extension, ok := masterExtensions[contentType]
	if !ok {
		return nil, false
	}
	return &Master{ContentType: contentType, Extension: extension, Data: data}, true
}

// serviceOnlyTypes are the types of the uploads the image processing service
// reads and this package does not. A file of HEIF still images is named either
// way.
var serviceOnlyTypes = []string{"image/heic", "image/heif", "image/avif", "image/jxl"}

// NeedsService reports whether contentType names a format that only the image
// processing service reads.
func NeedsService(contentType string) bool {
	return slices.Contains(serviceOnlyTypes, contentType)
}

// DetectContentType is [http.DetectContentType] for an upload, which also knows
// the formats [NeedsService] names.
func DetectContentType(data []byte) string {
	switch {
	case bytes.HasPrefix(data, []byte("\xff\x0a")),
		bytes.HasPrefix(data, []byte("\x00\x00\x00\x0cJXL \r\n\x87\n")):
		return "image/jxl"
	case len(data) >= 12 && string(data[4:8]) == "ftyp":
		switch brand := string(data[8:12]); {
		case brand == "avif":
			return "image/avif"
		case strings.HasPrefix(brand, "hei"), brand == "mif1":
			return "image/heic"
		}
	}
	return http.DetectContentType(data)
}
