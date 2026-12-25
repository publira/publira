package imageproc

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/draw"
)

// exifOrientationTag is the EXIF tag that says how a stored image is turned
// or mirrored for display, as one of the values 1 to 8.
const exifOrientationTag = 0x0112

// jpegOrientation reads the EXIF orientation of a JPEG, or 1, the stored
// orientation, when the file carries none or carries one that cannot be read.
//
// image/jpeg decodes the stored pixels and ignores EXIF, while a browser
// shows a JPEG turned the way its orientation says. A variant encoded from
// the decoded pixels carries no EXIF, so the turn has to be applied to the
// pixels before they are encoded, or the image is stored on its side.
func jpegOrientation(raw []byte) int {
	if len(raw) < 4 || raw[0] != 0xff || raw[1] != 0xd8 {
		return 1
	}
	for pos := 2; pos+4 <= len(raw); {
		if raw[pos] != 0xff {
			return 1
		}
		marker := raw[pos+1]
		switch {
		case marker == 0xff:
			// Fill byte before a marker.
			pos++
			continue
		case marker == 0x01 || (marker >= 0xd0 && marker <= 0xd7):
			// Markers without a length.
			pos += 2
			continue
		case marker == 0xda || marker == 0xd9:
			// The image data starts here; metadata segments come before it.
			return 1
		}
		length := int(binary.BigEndian.Uint16(raw[pos+2 : pos+4]))
		if length < 2 || pos+2+length > len(raw) {
			return 1
		}
		payload := raw[pos+4 : pos+2+length]
		if marker == 0xe1 && bytes.HasPrefix(payload, []byte("Exif\x00\x00")) {
			return tiffOrientation(payload[6:])
		}
		pos += 2 + length
	}
	return 1
}

// tiffOrientation reads the orientation tag from the first IFD of the TIFF
// structure an EXIF segment holds, or 1 when it is absent or malformed.
func tiffOrientation(tiff []byte) int {
	if len(tiff) < 8 {
		return 1
	}
	var order binary.ByteOrder
	switch string(tiff[:2]) {
	case "II":
		order = binary.LittleEndian
	case "MM":
		order = binary.BigEndian
	default:
		return 1
	}
	if order.Uint16(tiff[2:4]) != 42 {
		return 1
	}
	ifd := int(order.Uint32(tiff[4:8]))
	if ifd < 8 || ifd+2 > len(tiff) {
		return 1
	}
	count := int(order.Uint16(tiff[ifd : ifd+2]))
	for i := range count {
		entry := ifd + 2 + i*12
		if entry+12 > len(tiff) {
			return 1
		}
		if order.Uint16(tiff[entry:entry+2]) != exifOrientationTag {
			continue
		}
		// The value is a single SHORT, held in the first two bytes of the
		// entry's value field.
		const typeShort = 3
		if order.Uint16(tiff[entry+2:entry+4]) != typeShort || order.Uint32(tiff[entry+4:entry+8]) != 1 {
			return 1
		}
		if o := int(order.Uint16(tiff[entry+8 : entry+10])); o >= 1 && o <= 8 {
			return o
		}
		return 1
	}
	return 1
}

// swapsSides reports whether an image of EXIF orientation o is shown as wide
// as it is stored high.
func swapsSides(o int) bool {
	return o >= 5 && o <= 8
}

// applyOrientation returns src turned and mirrored the way EXIF orientation o
// asks for display. src is returned as it is for orientation 1 and for any
// value outside 1 to 8.
func applyOrientation(src image.Image, o int) image.Image {
	if o < 2 || o > 8 {
		return src
	}
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	stored := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.Draw(stored, stored.Bounds(), src, b.Min, draw.Src)

	dw, dh := w, h
	if swapsSides(o) {
		dw, dh = h, w
	}
	shown := image.NewRGBA(image.Rect(0, 0, dw, dh))
	for y := range dh {
		for x := range dw {
			var sx, sy int
			switch o {
			case 2: // mirrored left to right
				sx, sy = w-1-x, y
			case 3: // turned 180 degrees
				sx, sy = w-1-x, h-1-y
			case 4: // mirrored top to bottom
				sx, sy = x, h-1-y
			case 5: // mirrored along the top-left diagonal
				sx, sy = y, x
			case 6: // turned 90 degrees clockwise
				sx, sy = y, h-1-x
			case 7: // mirrored along the top-right diagonal
				sx, sy = w-1-y, h-1-x
			case 8: // turned 90 degrees counter-clockwise
				sx, sy = w-1-y, x
			}
			si := stored.PixOffset(sx, sy)
			di := shown.PixOffset(x, y)
			copy(shown.Pix[di:di+4], stored.Pix[si:si+4])
		}
	}
	return shown
}
