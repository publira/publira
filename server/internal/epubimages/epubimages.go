package epubimages

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/publira/epub"

	"github.com/publira/publira/server/internal/archiveimages"
	"github.com/publira/publira/server/internal/imageproc"
)

// Rejection identifies an ePub failure that callers present specially.
type Rejection string

const (
	RejectionInvalidEPUB      Rejection = "invalid_epub"
	RejectionInvalidEPUBSpine Rejection = "invalid_epub_spine"
	RejectionInvalidPath      Rejection = "invalid_path"
)

type rejectionError struct {
	err       error
	rejection Rejection
}

func (e *rejectionError) Error() string { return e.err.Error() }

func (e *rejectionError) Unwrap() error { return e.err }

// RejectionOf returns the stable category without requiring callers to inspect
// the user-facing error text.
func RejectionOf(err error) (Rejection, bool) {
	var rejectionErr *rejectionError
	if !errors.As(err, &rejectionErr) {
		return "", false
	}
	return rejectionErr.rejection, true
}

// ExtractImageInputs unpacks the images an ePub's spine shows, at most maxEntries
// of them adding up to at most maxBytes, and refuses an ePub past either bound
// before reading what crosses it.
//
// The bound is held twice, because neither check covers the other. Decoding
// inflates every entry of the manifest, whatever it is, so the sizes the entries
// state are held to it before that starts. A spine, though, can show one image
// any number of times, and each showing is a page of its own in memory, so the
// pages are added up as well. archive/zip fails a read past the size its entry
// states, so both can go by the stated sizes.
func ExtractImageInputs(epubData []byte, maxEntries int, maxBytes uint64) ([]archiveimages.Input, error) {
	doc, err := epub.Decode(bytes.NewReader(epubData), int64(len(epubData)), epub.WithMaxTotalUncompressedSize(int64(maxBytes)))
	if err != nil {
		if _, ok := errors.AsType[*epub.MaxTotalUncompressedSizeExceededError](err); ok {
			return nil, unpackedTooLargeError(maxBytes)
		}
		if _, ok := errors.AsType[*epub.SpineUnknownIDRefError](err); ok {
			return nil, &rejectionError{
				err:       fmt.Errorf("invalid epub spine reference: %w", err),
				rejection: RejectionInvalidEPUBSpine,
			}
		}
		return nil, &rejectionError{
			err:       fmt.Errorf("archive_data must be a valid epub file: %w", err),
			rejection: RejectionInvalidEPUB,
		}
	}
	if len(doc.Pages) == 0 {
		return nil, &rejectionError{
			err:       errors.New("epub contains no spine entries"),
			rejection: RejectionInvalidEPUBSpine,
		}
	}

	spineRefs, err := doc.ExtractReferencedImagesFromSpine()
	if err != nil {
		return nil, &rejectionError{
			err:       fmt.Errorf("invalid epub spine reference: %w", err),
			rejection: RejectionInvalidEPUBSpine,
		}
	}

	inputs := make([]archiveimages.Input, 0, len(spineRefs))
	var unpacked uint64
	for _, spineRef := range spineRefs {
		if spineRef.Asset == nil {
			return nil, &rejectionError{
				err:       errors.New("epub spine references a nil asset"),
				rejection: RejectionInvalidEPUBSpine,
			}
		}
		href, normalizeErr := archiveimages.NormalizeEntryPath(spineRef.Href)
		if normalizeErr != nil {
			return nil, &rejectionError{
				err:       fmt.Errorf("epub manifest contains invalid path %q", spineRef.Href),
				rejection: RejectionInvalidPath,
			}
		}
		ref := referencedAsset{href: href, asset: spineRef.Asset}
		if len(inputs) >= maxEntries {
			return nil, fmt.Errorf("archive contains more than %d images", maxEntries)
		}
		unpacked += ref.asset.Size
		if unpacked > maxBytes {
			return nil, unpackedTooLargeError(maxBytes)
		}

		data, readErr := readAssetData(ref)
		if readErr != nil {
			return nil, readErr
		}

		contentType := strings.TrimSpace(ref.asset.MimeType)
		if contentType == "" {
			contentType = archiveimages.EntryContentType(ref.href)
		}
		if contentType == "" {
			contentType = imageproc.DetectContentType(data)
		}

		inputs = append(inputs, archiveimages.Input{Filename: ref.href, ContentType: contentType, Data: data})
	}

	if len(inputs) == 0 {
		return nil, &rejectionError{
			err:       errors.New("epub contains no spine image assets"),
			rejection: RejectionInvalidEPUBSpine,
		}
	}

	return inputs, nil
}

func unpackedTooLargeError(maxBytes uint64) error {
	return fmt.Errorf("archive unpacks to more than %d bytes", maxBytes)
}

type referencedAsset struct {
	href  string
	asset *epub.Asset
}

func readAssetData(ref referencedAsset) ([]byte, error) {
	rc, err := ref.asset.Open()
	if err != nil {
		return nil, &archiveimages.EntryError{Path: ref.href, Err: fmt.Errorf("open: %w", err)}
	}
	data, err := io.ReadAll(io.LimitReader(rc, imageproc.MaxUploadBytes+1))
	closeErr := rc.Close()
	if err != nil {
		return nil, &archiveimages.EntryError{Path: ref.href, Err: fmt.Errorf("read: %w", err)}
	}
	if closeErr != nil {
		return nil, &archiveimages.EntryError{Path: ref.href, Err: fmt.Errorf("close: %w", closeErr)}
	}
	if len(data) == 0 {
		return nil, &archiveimages.EntryError{Path: ref.href, Err: errors.New("is empty")}
	}
	if len(data) > imageproc.MaxUploadBytes {
		return nil, &archiveimages.EntryError{Path: ref.href, Err: fmt.Errorf("exceeds %d bytes", imageproc.MaxUploadBytes)}
	}
	return data, nil
}
