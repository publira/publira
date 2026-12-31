package imageproc

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"io"
	"iter"
	"slices"
)

// colorProfile is what an image says of how its samples are to be shown: the
// ICC profile it embeds, and for a PNG the chunks that take the place of one.
type colorProfile struct {
	icc []byte
	// chunks are the color chunks of a PNG, each whole, in the order they are
	// stored in.
	chunks []byte
	// gray is whether icc describes gray samples, which only an image of one
	// channel can carry.
	gray bool
	// hdr is whether the samples are in one of the HDR transfer functions,
	// which 8 bits do not hold.
	hdr bool
}

const (
	jpegSOI  = 0xd8
	jpegAPP1 = 0xe1
	jpegAPP2 = 0xe2

	// iccSegmentMax is how much of a profile one JPEG segment holds beside its
	// own length, the name, and the two bytes that number it.
	iccSegmentMax = 0xffff - 2 - len(iccSegmentName) - 2

	iccSegmentName = "ICC_PROFILE\x00"
	exifHeader     = "Exif\x00\x00"
	pngSignature   = "\x89PNG\r\n\x1a\n"
	// pngHeaderLen is the signature and the IHDR chunk, which comes first and is
	// always 13 bytes long.
	pngHeaderLen = len(pngSignature) + 4 + 4 + 13 + 4

	// maxICCBytes bounds a profile. Those of displays and presses are from a few
	// hundred bytes to a few megabytes.
	maxICCBytes = 4 << 20
)

// jpegSegments iterates over the marker and the payload of the segments ahead
// of the image data. Metadata comes before it.
func jpegSegments(raw []byte) iter.Seq2[byte, []byte] {
	return func(yield func(byte, []byte) bool) {
		if len(raw) < 4 || raw[0] != 0xff || raw[1] != jpegSOI {
			return
		}
		for pos := 2; pos+4 <= len(raw); {
			if raw[pos] != 0xff {
				return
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
				return
			}
			length := int(binary.BigEndian.Uint16(raw[pos+2 : pos+4]))
			if length < 2 || pos+2+length > len(raw) {
				return
			}
			if !yield(marker, raw[pos+4:pos+2+length]) {
				return
			}
			pos += 2 + length
		}
	}
}

// pngChunks iterates over the type and the whole of the chunks of a PNG.
func pngChunks(raw []byte) iter.Seq2[string, []byte] {
	return func(yield func(string, []byte) bool) {
		if !bytes.HasPrefix(raw, []byte(pngSignature)) {
			return
		}
		for rest := raw[len(pngSignature):]; len(rest) >= 12; {
			length := int64(binary.BigEndian.Uint32(rest)) + 12
			if length > int64(len(rest)) {
				return
			}
			if !yield(string(rest[4:8]), rest[:length]) {
				return
			}
			rest = rest[length:]
		}
	}
}

// pngChunkData is the payload of a chunk pngChunks answers.
func pngChunkData(chunk []byte) []byte { return chunk[8 : len(chunk)-4] }

// webpChunks iterates over the type and the payload of the chunks of a WebP.
func webpChunks(raw []byte) iter.Seq2[string, []byte] {
	return func(yield func(string, []byte) bool) {
		if len(raw) < 12 || string(raw[:4]) != "RIFF" || string(raw[8:12]) != "WEBP" {
			return
		}
		for rest := raw[12:]; len(rest) >= 8; {
			length := int64(binary.LittleEndian.Uint32(rest[4:]))
			if length > int64(len(rest)-8) {
				return
			}
			if !yield(string(rest[:4]), rest[8:8+length]) {
				return
			}
			// A chunk of an odd length is padded to an even one.
			rest = rest[min(8+length+length%2, int64(len(rest))):]
		}
	}
}

// pngOrientation reads the EXIF orientation of a PNG as [jpegOrientation] does
// that of a JPEG.
func pngOrientation(raw []byte) int {
	for kind, chunk := range pngChunks(raw) {
		if kind == "eXIf" {
			return tiffOrientation(pngChunkData(chunk))
		}
	}
	return 1
}

// webpOrientation is [pngOrientation] for a WebP, some writers of which put the
// name a JPEG segment starts with ahead of the EXIF data.
func webpOrientation(raw []byte) int {
	for kind, data := range webpChunks(raw) {
		if kind == "EXIF" {
			return tiffOrientation(bytes.TrimPrefix(data, []byte(exifHeader)))
		}
	}
	return 1
}

// holdsSeveralFrames reports whether an uploaded GIF, PNG, or WebP holds more than one
// frame. A GIF or a PNG that holds one is a still image. A WebP that says it is
// an animation is taken at its word, because no decoder here reads one of a
// single frame either.
func holdsSeveralFrames(raw []byte) bool {
	contentType := DetectContentType(raw)
	if contentType == "image/png" {
		return pngHoldsSeveral(raw)
	}
	return isAnimated(raw, contentType)
}

// gifHoldsSeveral looks for the descriptor of a second frame. What cannot be read
// as a block ends the search, as it ends the image for a decoder.
func gifHoldsSeveral(raw []byte) bool {
	const (
		headerLen, descriptorLen = 13, 10
		extension, descriptor    = 0x21, 0x2c
	)
	if len(raw) < headerLen {
		return false
	}
	// A color table is there when the top bit is set, and the lowest three are
	// the exponent of its size.
	colorTable := func(flags byte) int {
		if flags&0x80 == 0 {
			return 0
		}
		return 3 << (flags&7 + 1)
	}
	afterSubBlocks := func(pos int) int {
		for pos < len(raw) && raw[pos] != 0 {
			pos += 1 + int(raw[pos])
		}
		return pos + 1
	}
	hasFrame := false
	for pos := headerLen + colorTable(raw[10]); pos < len(raw); {
		switch raw[pos] {
		case extension:
			pos = afterSubBlocks(pos + 2)
		case descriptor:
			if hasFrame {
				return true
			}
			if pos+descriptorLen > len(raw) {
				return false
			}
			hasFrame = true
			// The minimum code size is a byte of its own ahead of the pixels.
			pos = afterSubBlocks(pos + descriptorLen + colorTable(raw[pos+9]) + 1)
		default:
			return false
		}
	}
	return false
}

// pngHoldsSeveral counts the frames a PNG states. The image every decoder shows is
// one of them only when a frame control chunk comes ahead of it, and is one more
// otherwise.
func pngHoldsSeveral(raw []byte) bool {
	var frames uint32
	isAnimation, isFrame := false, false
	for kind, chunk := range pngChunks(raw) {
		switch data := pngChunkData(chunk); kind {
		case "acTL":
			if len(data) >= 4 {
				isAnimation, frames = true, binary.BigEndian.Uint32(data)
			}
		case "fcTL":
			isFrame = true
		case "IDAT":
			return isAnimation && (frames > 1 || (frames == 1 && !isFrame))
		}
	}
	return false
}

// isAnimated reports whether a stored image is an animation, which is delivered as
// it is stored: a GIF of several frames, or a PNG or a WebP that says it is one,
// even when it holds a single frame.
func isAnimated(raw []byte, contentType string) bool {
	switch contentType {
	case "image/gif":
		return gifHoldsSeveral(raw)
	case "image/png":
		for kind := range pngChunks(raw) {
			switch kind {
			case "acTL":
				return true
			case "IDAT":
				return false
			}
		}
	case "image/webp":
		// Only the extended format holds an animation, and its header comes first.
		const headerAt, animationBit = 20, 1 << 1
		return len(raw) > headerAt && string(raw[12:16]) == "VP8X" && raw[headerAt]&animationBit != 0
	}
	return false
}

// readColorProfile reads what raw, an image of contentType, says of its colors.
// A profile that cannot be read is left out, as it is where the image is shown.
func readColorProfile(raw []byte, contentType string) colorProfile {
	var profile colorProfile
	switch contentType {
	case "image/jpeg":
		profile.icc = jpegICC(raw)
	case "image/png":
		for kind, chunk := range pngChunks(raw) {
			if kind == "IDAT" {
				break
			}
			data := pngChunkData(chunk)
			switch kind {
			case "iCCP":
				profile.icc = pngICC(data)
			case "cICP":
				// The transfer functions of BT.2100, PQ and HLG, as H.273 numbers
				// them.
				profile.hdr = len(data) == 4 && (data[1] == 16 || data[1] == 18)
			case "cHRM", "gAMA", "sRGB":
			default:
				continue
			}
			profile.chunks = append(profile.chunks, chunk...)
		}
	case "image/webp":
		for kind, data := range webpChunks(raw) {
			if kind == "ICCP" {
				profile.icc = data
				break
			}
		}
	}
	// An ICC profile names the color space of its samples at byte 16.
	profile.gray = len(profile.icc) >= 20 && string(profile.icc[16:20]) == "GRAY"
	return profile
}

// jpegICC joins the profile a JPEG splits over numbered segments, or answers
// nil when one of them is missing.
func jpegICC(raw []byte) []byte {
	var parts [][]byte
	for marker, payload := range jpegSegments(raw) {
		data, ok := bytes.CutPrefix(payload, []byte(iccSegmentName))
		if marker != jpegAPP2 || !ok || len(data) < 2 {
			continue
		}
		number, count := int(data[0]), int(data[1])
		if parts == nil {
			parts = make([][]byte, count)
		}
		if number < 1 || number > len(parts) || count != len(parts) || parts[number-1] != nil {
			return nil
		}
		parts[number-1] = data[2:]
	}
	if slices.ContainsFunc(parts, func(part []byte) bool { return part == nil }) {
		return nil
	}
	return bytes.Join(parts, nil)
}

// pngICC inflates the profile of an iCCP chunk, or answers nil when it cannot.
func pngICC(data []byte) []byte {
	_, compressed, ok := bytes.Cut(data, []byte{0})
	if !ok || len(compressed) < 1 || compressed[0] != 0 {
		return nil
	}
	inflated, err := zlib.NewReader(bytes.NewReader(compressed[1:]))
	if err != nil {
		return nil
	}
	icc, err := io.ReadAll(io.LimitReader(inflated, maxICCBytes+1))
	if err != nil || len(icc) > maxICCBytes {
		return nil
	}
	return icc
}

// errProfileTooLarge marks a profile that the format it has to go into does not
// hold.
var errProfileTooLarge = errors.New("color profile is too large")

// intoJPEG returns encoded, a JPEG without metadata, with the profile in it.
func (p colorProfile) intoJPEG(encoded []byte) ([]byte, error) {
	count := (len(p.icc) + iccSegmentMax - 1) / iccSegmentMax
	if count > 255 {
		return nil, errProfileTooLarge
	}
	var segments []byte
	number := 0
	for part := range slices.Chunk(p.icc, iccSegmentMax) {
		number++
		segments = append(segments, 0xff, jpegAPP2)
		segments = binary.BigEndian.AppendUint16(segments, uint16(2+len(iccSegmentName)+2+len(part)))
		segments = append(segments, iccSegmentName...)
		segments = append(segments, byte(number), byte(count))
		segments = append(segments, part...)
	}
	return slices.Insert(encoded, 2, segments...), nil
}

// intoPNG returns encoded, a PNG without color chunks, with the profile in it.
func (p colorProfile) intoPNG(encoded []byte) ([]byte, error) {
	chunks := p.chunks
	if chunks == nil && len(p.icc) > 0 {
		var data bytes.Buffer
		// The name of the profile, and the only compression method there is.
		data.WriteString("ICC\x00\x00")
		deflated := zlib.NewWriter(&data)
		if _, err := deflated.Write(p.icc); err != nil {
			return nil, err
		}
		if err := deflated.Close(); err != nil {
			return nil, err
		}
		chunks = appendPNGChunk(nil, "iCCP", data.Bytes())
	}
	return slices.Insert(encoded, pngHeaderLen, chunks...), nil
}

func appendPNGChunk(out []byte, kind string, data []byte) []byte {
	out = binary.BigEndian.AppendUint32(out, uint32(len(data)))
	start := len(out)
	out = append(out, kind...)
	out = append(out, data...)
	return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(out[start:]))
}
