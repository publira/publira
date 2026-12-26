package imageproc

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"image"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

var updateVariantFixtures = flag.Bool("update", false, "rewrite the variants under "+variantFixturesDir+" from what this package makes")

// variantFixturesDir holds uploads and the variants made of them, which the
// tests of crates/image-codec compare its own to.
const variantFixturesDir = "../../../crates/image-codec/fixtures"

// variantFixture is one row of variants.json: an upload, the function of this
// package that stores it, and what that makes. The tests of
// crates/image-codec ask for the same with Shapes in place of Build and Aspect.
type variantFixture struct {
	Name        string           `json:"name"`
	Original    string           `json:"original"`
	ContentType string           `json:"contentType"`
	Build       string           `json:"build"`
	Aspect      string           `json:"aspect,omitempty"`
	Crop        *CropRect        `json:"crop,omitempty"`
	Shapes      []map[string]any `json:"shapes,omitempty"`
	Variants    []fixtureVariant `json:"variants"`
}

type fixtureVariant struct {
	File        string `json:"file"`
	ContentType string `json:"contentType"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
}

func readVariantFixture(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(variantFixturesDir, name))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func (f variantFixture) build(raw []byte) ([]Variant, error) {
	one := func(variant Variant, err error) ([]Variant, error) {
		return []Variant{variant}, err
	}
	switch f.Build {
	case "BuildVariants":
		return BuildVariants(raw, f.ContentType)
	case "BuildEyeCatchAspectVariants":
		return BuildEyeCatchAspectVariants(raw, f.ContentType, f.Aspect, f.Crop)
	case "BuildIcon":
		return one(BuildIcon(raw, f.ContentType))
	case "BuildUserIcon":
		return one(BuildUserIcon(raw, f.ContentType, f.Crop))
	case "BuildLogo":
		return one(BuildLogo(raw, f.ContentType))
	case "BuildBrandMark":
		return one(BuildBrandMark(raw, f.ContentType, "mark"))
	case "BuildSignInImage":
		return one(BuildSignInImage(raw, f.ContentType))
	case "BuildEpisodePreview":
		return one(BuildEpisodePreview(raw))
	default:
		return nil, fmt.Errorf("unknown build %q", f.Build)
	}
}

func decodeFixture(t *testing.T, data []byte) image.Image {
	t.Helper()
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	return img
}

// meanChannelDifference is how far apart two images of one size are, per
// channel, of 255.
func meanChannelDifference(a, b image.Image) float64 {
	var total float64
	bounds := a.Bounds()
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			ar, ag, ab, aa := a.At(x, y).RGBA()
			br, bg, bb, ba := b.At(x, y).RGBA()
			for _, pair := range [][2]uint32{{ar, br}, {ag, bg}, {ab, bb}, {aa, ba}} {
				total += float64(max(pair[0], pair[1])-min(pair[0], pair[1])) / 257
			}
		}
	}
	return total / float64(bounds.Dx()*bounds.Dy()*4)
}

// The variants crates/image-codec is held to are what this package makes. After
// a row is added, or what this package makes has changed, rewrite them with
//
//	go test ./internal/imageproc -run TestVariantFixturesAreWhatThisPackageMakes -update
func TestVariantFixturesAreWhatThisPackageMakes(t *testing.T) {
	var fixtures []variantFixture
	if err := json.Unmarshal(readVariantFixture(t, "variants.json"), &fixtures); err != nil {
		t.Fatal(err)
	}
	for i, fixture := range fixtures {
		t.Run(fixture.Name, func(t *testing.T) {
			variants, err := fixture.build(readVariantFixture(t, "originals/"+fixture.Original))
			if err != nil {
				t.Fatal(err)
			}
			made := make([]fixtureVariant, 0, len(variants))
			for _, variant := range variants {
				made = append(made, fixtureVariant{
					File:        fixture.Name + "-" + variant.Label + variant.Extension,
					ContentType: variant.ContentType,
					Width:       variant.Width,
					Height:      variant.Height,
				})
			}
			if *updateVariantFixtures {
				fixtures[i].Variants = made
				for j, variant := range variants {
					path := filepath.Join(variantFixturesDir, "variants", made[j].File)
					if err := os.WriteFile(path, variant.Data, 0o644); err != nil {
						t.Fatal(err)
					}
				}
				return
			}
			if !slices.Equal(made, fixture.Variants) {
				t.Fatalf("made %+v, want %+v", made, fixture.Variants)
			}
			for j, variant := range variants {
				got := decodeFixture(t, variant.Data)
				want := decodeFixture(t, readVariantFixture(t, "variants/"+made[j].File))
				if got.Bounds() != want.Bounds() {
					t.Fatalf("%s is %v, want %v", made[j].File, got.Bounds(), want.Bounds())
				}
				if difference := meanChannelDifference(got, want); difference > 0.5 {
					t.Errorf("%s differs by %.2f on average, want at most 0.5", made[j].File, difference)
				}
			}
		})
	}
	if *updateVariantFixtures {
		data, err := json.MarshalIndent(fixtures, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(variantFixturesDir, "variants.json")
		if err := os.WriteFile(path, append(data, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
