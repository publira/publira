package imageproc

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"math"

	xdraw "golang.org/x/image/draw"
)

// ErrDeliverAsStored marks an image that ScaleDown, or the image processing
// service in its place, makes nothing of by design, and which is delivered as it
// is stored: one in a format it does not scale, an animation, one within the size
// asked for, and one whose colors what it writes cannot hold. Its other errors say what is wrong with the image.
var ErrDeliverAsStored = errors.New("the image is delivered as it is stored")

// ErrScaledTooLarge marks a scaled image over the byte limit it was asked for
// with.
var ErrScaledTooLarge = errors.New("scaled image exceeds the size limit")

// ScaleDown fits a stored JPEG, PNG, GIF, or WebP in a box of width x height,
// whose zero side is unbounded, and encodes it without a native codec: a JPEG as
// JPEG, a PNG or a GIF as PNG, and a WebP as PNG when it has transparency and as
// JPEG otherwise. quality is that of a JPEG, from 1 to 100, and zero is the
// default.
//
// The image comes out upright, with the orientation of a JPEG or a PNG applied,
// and carries the color profile of the original. maxBytes bounds the result.
func ScaleDown(raw []byte, width, height, quality, maxBytes int) (Variant, error) {
	contentType := DetectContentType(raw)
	var orientation int
	switch contentType {
	case "image/jpeg":
		orientation = jpegOrientation(raw)
	case "image/png":
		orientation = pngOrientation(raw)
	case "image/gif":
	case "image/webp":
		// Not everything that shows a WebP turns it, so its turn is left to whoever
		// does, as the image processing service leaves it.
		if webpOrientation(raw) != 1 {
			return Variant{}, ErrDeliverAsStored
		}
	default:
		return Variant{}, ErrDeliverAsStored
	}
	if isAnimated(raw, contentType) {
		return Variant{}, ErrDeliverAsStored
	}

	in, err := inspect(raw, contentType, MaxUploadBytes)
	if err != nil {
		return Variant{}, err
	}
	stored := image.Pt(in.config.Width, in.config.Height)
	shown := stored
	if swapsSides(orientation) {
		shown.X, shown.Y = shown.Y, shown.X
	}
	var size image.Point
	size.X, size.Y = Shape{MaxWidth: width, MaxHeight: height}.fit(shown.X, shown.Y)
	profile := readColorProfile(raw, contentType)
	// A JPEG of four channels is in CMYK, and the encoder writes none.
	if size == shown || profile.hdr || in.config.ColorModel == color.CMYKModel {
		return Variant{}, ErrDeliverAsStored
	}

	src, err := in.decode()
	if err != nil {
		return Variant{}, err
	}
	gray := isGray(src)
	if profile.gray && !gray {
		return Variant{}, ErrDeliverAsStored
	}
	switch contentType {
	case "image/webp":
		expandVideoRange(src)
	case "image/gif":
		src = onCanvas(src, stored)
	}

	// Turned once it is small, which takes a fraction of the memory.
	target := size
	if swapsSides(orientation) {
		target.X, target.Y = target.Y, target.X
	}
	scaled := applyOrientation(resample(src, target.X, target.Y), orientation).(*image.RGBA)

	out := Variant{ContentType: contentType, Width: size.X, Height: size.Y}
	switch contentType {
	case "image/gif":
		out.ContentType = "image/png"
	case "image/webp":
		out.ContentType = "image/jpeg"
		if !scaled.Opaque() {
			out.ContentType = "image/png"
		}
	}
	out.Extension = extensionOf(out.ContentType)

	var pixels image.Image = scaled
	if gray {
		pixels = grayOf(scaled)
	}
	encoded := limitedBuffer{limit: maxBytes}
	if out.ContentType == "image/png" {
		if err = png.Encode(&encoded, pixels); err == nil {
			out.Data, err = profile.intoPNG(encoded.Bytes())
		}
	} else {
		if quality == 0 {
			quality = jpegQuality
		}
		if err = jpeg.Encode(&encoded, pixels, &jpeg.Options{Quality: quality}); err == nil {
			out.Data, err = profile.intoJPEG(encoded.Bytes())
		}
	}
	switch {
	case err != nil:
		return Variant{}, fmt.Errorf("encode a scaled image: %w", err)
	case len(out.Data) > maxBytes:
		return Variant{}, ErrScaledTooLarge
	}
	return out, nil
}

// limitedBuffer refuses what would make it longer than limit.
type limitedBuffer struct {
	bytes.Buffer
	limit int
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if b.Len()+len(p) > b.limit {
		return 0, ErrScaledTooLarge
	}
	return b.Buffer.Write(p)
}

func isGray(src image.Image) bool {
	switch src.(type) {
	case *image.Gray, *image.Gray16:
		return true
	}
	return false
}

// grayOf keeps one channel of an opaque image whose channels are all alike.
func grayOf(src *image.RGBA) *image.Gray {
	gray := image.NewGray(src.Rect)
	for i := range gray.Pix {
		gray.Pix[i] = src.Pix[4*i]
	}
	return gray
}

// onCanvas draws the frame of a GIF where it belongs on its canvas, the rest of
// which is transparent. The image package answers the frame alone.
func onCanvas(frame image.Image, canvas image.Point) image.Image {
	whole := image.Rectangle{Max: canvas}
	if frame.Bounds() == whole {
		return frame
	}
	drawn := image.NewRGBA(whole)
	draw.Draw(drawn, frame.Bounds(), frame, frame.Bounds().Min, draw.Src)
	return drawn
}

// expandVideoRange turns the samples of a lossy WebP into the ones the image
// package takes them for. VP8 keeps luma in 16 to 235 and chroma in 16 to 240,
// and golang.org/x/image/webp answers them as they are in an image.YCbCr, whose
// samples take the whole of a byte as those of a JPEG do. Black would come out
// as a dark gray, and white as a light one.
func expandVideoRange(src image.Image) {
	var planes *image.YCbCr
	switch src := src.(type) {
	case *image.YCbCr:
		planes = src
	case *image.NYCbCrA:
		planes = &src.YCbCr
	default:
		return
	}
	var luma, chroma [256]uint8
	for i := range 256 {
		luma[i] = toByte(float32(i-16) * 255 / 219)
		chroma[i] = toByte(float32(i-128)*255/224 + 128)
	}
	for i, y := range planes.Y {
		planes.Y[i] = luma[y]
	}
	for i := range planes.Cb {
		planes.Cb[i], planes.Cr[i] = chroma[planes.Cb[i]], chroma[planes.Cr[i]]
	}
}

// resample scales src down to width x height with the Catmull-Rom kernel, as
// encode does.
//
// golang.org/x/image/draw holds the whole image between its horizontal and its
// vertical pass, 32 bytes a pixel at the source's height, which is more than a
// gigabyte for the largest image at a width near its own. A request names that
// width, so this holds only the rows the kernel covers.
func resample(src image.Image, width, height int) *image.RGBA {
	bounds := src.Bounds()
	columns, rows := kernelSpans(bounds.Dx(), width), kernelSpans(bounds.Dy(), height)
	held := 0
	for _, row := range rows {
		held = max(held, len(row.weights))
	}
	ring := make([][]float32, held)
	for i := range ring {
		ring[i] = make([]float32, 4*width)
	}

	dst := image.NewRGBA(image.Rect(0, 0, width, height))
	source := image.NewRGBA(image.Rect(0, 0, bounds.Dx(), 1))
	sums := make([]float32, 4*width)
	read := 0
	for y, row := range rows {
		for ; read < row.first+len(row.weights); read++ {
			draw.Draw(source, source.Rect, src, image.Pt(bounds.Min.X, bounds.Min.Y+read), draw.Src)
			scaleRow(ring[read%held], source.Pix, columns)
		}
		clear(sums)
		for i, weight := range row.weights {
			for x, value := range ring[(row.first+i)%held] {
				sums[x] += weight * value
			}
		}
		out := dst.Pix[y*dst.Stride:]
		for x := 0; x < len(sums); x += 4 {
			// The kernel overshoots at an edge, and a premultiplied color is
			// never above its alpha.
			alpha := toByte(sums[x+3])
			out[x], out[x+1], out[x+2], out[x+3] = min(toByte(sums[x]), alpha), min(toByte(sums[x+1]), alpha), min(toByte(sums[x+2]), alpha), alpha
		}
	}
	return dst
}

// scaleRow scales a row of premultiplied RGBA to the width of columns.
func scaleRow(dst []float32, src []uint8, columns []kernelSpan) {
	for x, column := range columns {
		var r, g, b, a float32
		pixels := src[4*column.first:]
		for i, weight := range column.weights {
			pixel := pixels[4*i : 4*i+4 : 4*i+4]
			r += weight * float32(pixel[0])
			g += weight * float32(pixel[1])
			b += weight * float32(pixel[2])
			a += weight * float32(pixel[3])
		}
		dst[4*x], dst[4*x+1], dst[4*x+2], dst[4*x+3] = r, g, b, a
	}
}

// kernelSpan is the run of source samples one scaled sample is made of, and how
// much of each.
type kernelSpan struct {
	first   int
	weights []float32
}

// kernelSpans are the spans that scale a side of from samples down to to.
func kernelSpans(from, to int) []kernelSpan {
	scale := float64(from) / float64(to)
	radius := xdraw.CatmullRom.Support * scale
	spans := make([]kernelSpan, to)
	for i := range spans {
		center := (float64(i)+0.5)*scale - 0.5
		first := max(int(math.Ceil(center-radius)), 0)
		last := min(int(math.Floor(center+radius)), from-1)
		weights := make([]float32, last-first+1)
		var sum float32
		for j := range weights {
			weights[j] = float32(xdraw.CatmullRom.At(math.Abs(float64(first+j)-center) / scale))
			sum += weights[j]
		}
		for j := range weights {
			weights[j] /= sum
		}
		spans[i] = kernelSpan{first: first, weights: weights}
	}
	return spans
}

func toByte(value float32) uint8 {
	return uint8(min(max(value, 0), 255) + 0.5)
}
