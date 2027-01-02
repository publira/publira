package protomapper

import (
	"database/sql"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/apitime"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/episodeimagesettings"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/ownerimages"
	publiratypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
)

// SeriesRow is the columns a Series message is built from, whichever query read
// them. A column a read leaves at its zero value is one that read does not
// answer.
type SeriesRow struct {
	ID       uuid.UUID
	PublicID string
	Title    string

	// Locale is the locale Title and Synopsis were served in. Only the public
	// reads serve one.
	Locale string

	// The columns below are on the reads where the series stands for itself
	// rather than for a link to it. A link drawn with the series' picture
	// carries AgeRating too, for the client to interpose its confirmation on.
	Synopsis               string
	Status                 sql.NullString
	AgeRating              sql.NullString
	ScheduleWeekdays       []int32
	EyeCatchImageUpdatedAt sql.NullTime
	LabelID                uuid.NullUUID
	LabelPublicID          sql.NullString
	LabelName              sql.NullString

	// FreeEpisodeCount is on the public reads alone.
	FreeEpisodeCount int32

	// The columns below are on the console's reads alone. Availability is not
	// valid on a public read, which has already left out every series the
	// caller may not show.
	IsPublished           bool
	PublishedAt           sql.NullTime
	ReadingPeriodHours    sql.NullInt32
	RentalPeriodHours     sql.NullInt32
	BundleDiscountPercent sql.NullInt32
	Availability          sql.NullString
}

// Series builds the message of a series. It fails on a stored status, age
// rating, or availability this build does not know rather than answering a
// series described by a value it guessed.
//
// The listing columns arrive through a LEFT JOIN, so they are absent for a
// series with no listing row at all; the enums stay unspecified there, which
// says the tenant has stated nothing.
//
// The creators, genres, tags, rating, and eye-catch variants are the caller's
// to fill in: they come from reads of their own or from aggregates each query
// shapes its own way.
func Series(row SeriesRow) (*publiratypesv1.Series, error) {
	series := &publiratypesv1.Series{
		Id:                    row.ID.String(),
		PublicId:              row.PublicID,
		Title:                 row.Title,
		Locale:                row.Locale,
		Synopsis:              row.Synopsis,
		ScheduleWeekdays:      ScheduleWeekdaysFromStored(row.ScheduleWeekdays),
		FreeEpisodeCount:      row.FreeEpisodeCount,
		IsPublished:           row.IsPublished,
		ReadingPeriodHours:    row.ReadingPeriodHours.Int32,
		RentalPeriodHours:     row.RentalPeriodHours.Int32,
		BundleDiscountPercent: row.BundleDiscountPercent.Int32,
	}
	if row.LabelPublicID.Valid {
		series.Label = Label(row.LabelPublicID.String, row.LabelName.String)
		if row.LabelID.Valid {
			series.Label.Id = row.LabelID.UUID.String()
		}
	}
	if row.Status.Valid {
		status, err := SeriesStatusFromStored(row.Status.String)
		if err != nil {
			return nil, err
		}
		series.Status = status
	}
	if row.AgeRating.Valid {
		ageRating, err := SeriesAgeRatingFromStored(row.AgeRating.String)
		if err != nil {
			return nil, err
		}
		series.AgeRating = ageRating
	}
	if row.Availability.Valid {
		availability, err := SurfaceAvailabilityFromStored(row.Availability.String)
		if err != nil {
			return nil, err
		}
		series.Availability = availability
	}
	if row.EyeCatchImageUpdatedAt.Valid {
		series.EyeCatchImageUpdatedAt = apitime.Format(row.EyeCatchImageUpdatedAt.Time)
	}
	if row.PublishedAt.Valid {
		series.PublishedAt = apitime.Format(row.PublishedAt.Time)
	}
	return series, nil
}

// SeriesFromGetSeriesByPublicIDForTenantRow maps the console's read of one
// series.
func SeriesFromGetSeriesByPublicIDForTenantRow(row dbmodels.GetSeriesByPublicIDForTenantRow) (*publiratypesv1.Series, error) {
	return Series(SeriesRow{
		ID:                     row.ID,
		PublicID:               row.PublicID,
		Title:                  row.Title,
		Synopsis:               row.Synopsis,
		Status:                 row.Status,
		AgeRating:              row.AgeRating,
		ScheduleWeekdays:       row.ScheduleWeekdays,
		EyeCatchImageUpdatedAt: row.EyeCatchImageUpdatedAt,
		LabelID:                row.LabelID,
		LabelPublicID:          row.LabelPublicID,
		LabelName:              row.LabelName,
		IsPublished:            row.IsPublished,
		PublishedAt:            row.PublishedAt,
		ReadingPeriodHours:     row.ReadingPeriodHours,
		RentalPeriodHours:      row.RentalPeriodHours,
		BundleDiscountPercent:  row.BundleDiscountPercent,
		Availability:           sql.NullString{String: row.Availability, Valid: true},
	})
}

// SeriesFromGetSeriesByIDForTenantRow maps the same columns
// SeriesFromGetSeriesByPublicIDForTenantRow does, read by id.
func SeriesFromGetSeriesByIDForTenantRow(row dbmodels.GetSeriesByIDForTenantRow) (*publiratypesv1.Series, error) {
	return SeriesFromGetSeriesByPublicIDForTenantRow(dbmodels.GetSeriesByPublicIDForTenantRow(row))
}

// EpisodeRow is the columns an Episode message is built from, whichever query
// read them. A column a read leaves at its zero value is one that read does
// not answer; proto/publira/types/v1 says of each field which reads set it.
type EpisodeRow struct {
	ID         uuid.UUID
	PublicID   string
	Title      string
	OrderIndex int32

	// Locale is the locale Title was served in. Only the public reads serve
	// one.
	Locale string

	// The listing, absent where the episode is only named, as in a reader's
	// purchases and history.
	Price              int32
	Status             string
	ReadingPeriodHours sql.NullInt32
	ScheduledAt        sql.NullTime
	PublishedAt        sql.NullTime

	// FreeUntil is on the public reads that carry Price.
	FreeUntil sql.NullTime

	// The rental is on the console's reads and on the public ones a reader
	// buys the episode from. The listing holds both columns or neither.
	RentalPrice       sql.NullInt32
	RentalPeriodHours sql.NullInt32

	// The campaign is on the public reads a reader buys the episode from. The
	// view that answers it has a row with both columns or none.
	CampaignPrice  sql.NullInt32
	CampaignEndsAt sql.NullTime

	// PreviewPageCount is on the console's reads and on the public read of one
	// episode.
	PreviewPageCount int32

	// BodyKind is on the reads PreviewPageCount is on.
	BodyKind publiratypesv1.EpisodeBodyKind

	// RatingCount is on the public read of one episode alone: a rating is
	// given at the end of an episode, so the count stands with the episode a
	// reader opened rather than with every link to one.
	RatingCount int64
}

// EpisodeBodyKind names what the body of an episode is made of, from whether it
// has a text body.
func EpisodeBodyKind(hasText bool) publiratypesv1.EpisodeBodyKind {
	if hasText {
		return publiratypesv1.EpisodeBodyKind_EPISODE_BODY_KIND_TEXT
	}
	return publiratypesv1.EpisodeBodyKind_EPISODE_BODY_KIND_IMAGES
}

// Episode builds the message of an episode.
//
// The creators, reading layout, availabilities, and eye-catch are the caller's
// to fill in: they come from reads of their own, or name a stored value whose
// refusal the caller reports.
func Episode(row EpisodeRow) *publiratypesv1.Episode {
	episode := &publiratypesv1.Episode{
		Id:                 row.ID.String(),
		PublicId:           row.PublicID,
		Title:              row.Title,
		Locale:             row.Locale,
		OrderIndex:         row.OrderIndex,
		Price:              row.Price,
		Status:             row.Status,
		ReadingPeriodHours: row.ReadingPeriodHours.Int32,
		PreviewPageCount:   row.PreviewPageCount,
		BodyKind:           row.BodyKind,
		RatingCount:        row.RatingCount,
	}
	if row.ScheduledAt.Valid {
		episode.ScheduledAt = apitime.Format(row.ScheduledAt.Time)
	}
	if row.PublishedAt.Valid {
		episode.PublishedAt = apitime.Format(row.PublishedAt.Time)
	}
	if row.FreeUntil.Valid {
		episode.FreeUntil = apitime.Format(row.FreeUntil.Time)
	}
	if row.RentalPrice.Valid && row.RentalPeriodHours.Valid {
		episode.RentalPrice = row.RentalPrice.Int32
		episode.RentalPeriodHours = row.RentalPeriodHours.Int32
	}
	if row.CampaignPrice.Valid && row.CampaignEndsAt.Valid {
		episode.CampaignPrice = row.CampaignPrice.Int32
		episode.CampaignEndsAt = apitime.Format(row.CampaignEndsAt.Time)
	}
	return episode
}

// EpisodeFromGetEpisodeByIDForTenantRow maps the console's read of one episode
// by id.
func EpisodeFromGetEpisodeByIDForTenantRow(row dbmodels.GetEpisodeByIDForTenantRow) *publiratypesv1.Episode {
	return Episode(EpisodeRow{
		ID:                 row.ID,
		PublicID:           row.PublicID,
		Title:              row.Title,
		OrderIndex:         row.OrderIndex,
		Price:              row.Price,
		Status:             row.Status,
		ReadingPeriodHours: row.ReadingPeriodHours,
		ScheduledAt:        row.ScheduledAt,
		PublishedAt:        row.PublishedAt,
		RentalPrice:        row.RentalPrice,
		RentalPeriodHours:  row.RentalPeriodHours,
		PreviewPageCount:   row.PreviewPageCount,
		BodyKind:           EpisodeBodyKind(row.HasText),
	})
}

// EpisodeFromGetEpisodeByPublicIDForTenantAndSeriesRow maps the console's read
// of one episode by public ID.
func EpisodeFromGetEpisodeByPublicIDForTenantAndSeriesRow(row dbmodels.GetEpisodeByPublicIDForTenantAndSeriesRow) *publiratypesv1.Episode {
	return Episode(EpisodeRow{
		ID:                 row.ID,
		PublicID:           row.PublicID,
		Title:              row.Title,
		OrderIndex:         row.OrderIndex,
		Price:              row.Price,
		Status:             row.Status,
		ReadingPeriodHours: row.ReadingPeriodHours,
		ScheduledAt:        row.ScheduledAt,
		PublishedAt:        row.PublishedAt,
		RentalPrice:        row.RentalPrice,
		RentalPeriodHours:  row.RentalPeriodHours,
		PreviewPageCount:   row.PreviewPageCount,
		BodyKind:           EpisodeBodyKind(row.HasText),
	})
}

// EpisodeFromListEpisodesBySeriesForTenantRow maps an episode of the console's
// list of a series.
func EpisodeFromListEpisodesBySeriesForTenantRow(row dbmodels.ListEpisodesBySeriesForTenantRow) *publiratypesv1.Episode {
	return Episode(EpisodeRow{
		ID:                 row.ID,
		PublicID:           row.PublicID,
		Title:              row.Title,
		OrderIndex:         row.OrderIndex,
		Price:              row.Price,
		Status:             row.Status,
		ReadingPeriodHours: row.ReadingPeriodHours,
		ScheduledAt:        row.ScheduledAt,
		PublishedAt:        row.PublishedAt,
		RentalPrice:        row.RentalPrice,
		RentalPeriodHours:  row.RentalPeriodHours,
		PreviewPageCount:   row.PreviewPageCount,
		BodyKind:           EpisodeBodyKind(row.HasText),
	})
}

// EpisodeFromGetPublishedEpisodeForTenantRow maps the episode a reader opened.
func EpisodeFromGetPublishedEpisodeForTenantRow(row dbmodels.GetPublishedEpisodeForTenantRow) *publiratypesv1.Episode {
	return Episode(EpisodeRow{
		ID:                 row.ID,
		PublicID:           row.PublicID,
		Title:              row.Title,
		Locale:             row.TitleLocale,
		OrderIndex:         row.OrderIndex,
		Price:              row.Price,
		Status:             row.Status,
		ReadingPeriodHours: row.ReadingPeriodHours,
		ScheduledAt:        row.ScheduledAt,
		PublishedAt:        row.PublishedAt,
		FreeUntil:          row.FreeUntil,
		RentalPrice:        row.RentalPrice,
		RentalPeriodHours:  row.RentalPeriodHours,
		CampaignPrice:      row.CampaignPrice,
		CampaignEndsAt:     row.CampaignEndsAt,
		PreviewPageCount:   row.PreviewPageCount,
		BodyKind:           EpisodeBodyKind(row.HasText),
		RatingCount:        row.RatingCount,
	})
}

// EpisodeFromGetMySeriesReadingProgressRow maps the episode a reader is in the
// middle of. It leads to the episode rather than selling it, so it carries no
// rental, campaign, or preview page count.
func EpisodeFromGetMySeriesReadingProgressRow(row dbmodels.GetMySeriesReadingProgressRow) *publiratypesv1.Episode {
	return Episode(EpisodeRow{
		ID:                 row.EpisodeID,
		PublicID:           row.EpisodePublicID,
		Title:              row.EpisodeTitle,
		Locale:             row.EpisodeTitleLocale,
		OrderIndex:         row.OrderIndex,
		Price:              row.Price,
		Status:             row.Status,
		ReadingPeriodHours: row.ReadingPeriodHours,
		ScheduledAt:        row.ScheduledAt,
		PublishedAt:        row.PublishedAt,
		FreeUntil:          row.FreeUntil,
	})
}

// EpisodeFromListMyRecentSeriesRow maps the episode a recently read series is
// continued from, which leaves out what
// EpisodeFromGetMySeriesReadingProgressRow does. Backward pages arrive as
// ListMyRecentSeriesAscRow and are converted to this identical row type by the
// caller.
func EpisodeFromListMyRecentSeriesRow(row dbmodels.ListMyRecentSeriesDescRow) *publiratypesv1.Episode {
	return Episode(EpisodeRow{
		ID:                 row.EpisodeID,
		PublicID:           row.EpisodePublicID,
		Title:              row.EpisodeTitle,
		Locale:             row.EpisodeTitleLocale,
		OrderIndex:         row.OrderIndex,
		Price:              row.Price,
		Status:             row.Status,
		ReadingPeriodHours: row.ReadingPeriodHours,
		ScheduledAt:        row.ScheduledAt,
		PublishedAt:        row.PublishedAt,
		FreeUntil:          row.FreeUntil,
	})
}

// SetEpisodePrices puts onto each episode what opening it costs the reader now,
// from the rows ListReaderEpisodeAccessByIDs read for them.
func SetEpisodePrices(episodes []*publiratypesv1.Episode, rows []dbmodels.ListReaderEpisodeAccessByIDsRow) {
	byID := make(map[string]dbmodels.ListReaderEpisodeAccessByIDsRow, len(rows))
	for _, row := range rows {
		byID[row.ID.String()] = row
	}
	for _, episode := range episodes {
		row, ok := byID[episode.GetId()]
		if !ok {
			continue
		}
		episode.Price = row.Price
		episode.ReadingPeriodHours = row.ReadingPeriodHours.Int32
		episode.FreeUntil = ""
		if row.FreeUntil.Valid {
			episode.FreeUntil = apitime.Format(row.FreeUntil.Time)
		}
		if row.CampaignPrice.Valid && row.CampaignEndsAt.Valid {
			episode.CampaignPrice = row.CampaignPrice.Int32
			episode.CampaignEndsAt = apitime.Format(row.CampaignEndsAt.Time)
		}
	}
}

// EpisodeFromListPublishedEpisodesRow maps an episode of the catalogue-wide
// list. Backward pages arrive as ListPublishedEpisodesAscRow and are converted
// to this identical row type by the caller.
func EpisodeFromListPublishedEpisodesRow(row dbmodels.ListPublishedEpisodesDescRow) *publiratypesv1.Episode {
	return Episode(EpisodeRow{
		ID:                 row.EpisodeID,
		PublicID:           row.EpisodePublicID,
		Title:              row.EpisodeTitle,
		Locale:             row.EpisodeTitleLocale,
		OrderIndex:         row.EpisodeOrderIndex,
		Price:              row.Price,
		Status:             row.Status,
		ReadingPeriodHours: row.ReadingPeriodHours,
		PublishedAt:        sql.NullTime{Time: row.PublishedAt, Valid: true},
		FreeUntil:          row.FreeUntil,
	})
}

// EpisodeImageFromEpisodeImage describes a page of an episode, which the image
// routes deliver as a puzzle when puzzle says so.
func EpisodeImageFromEpisodeImage(origin ImageOrigin, row dbmodels.ListEpisodeImagesByEpisodeIDRow, puzzle bool) *publiratypesv1.EpisodeImage {
	return &publiratypesv1.EpisodeImage{
		Id:            row.ID.String(),
		ImageUrl:      origin.imageURL("/images/episodes/%s", row.ID.String()) + episodeimagesettings.PageQuery(puzzle),
		ContentType:   row.ContentType,
		FileSizeBytes: row.FileSizeBytes,
		DisplayOrder:  row.DisplayOrder,
		Width:         row.Width,
		Height:        row.Height,
	}
}

// EpisodePreviewImageFromRow describes the preview image-server renders of one
// opening page. The size is the rendition's, worked out from the page the
// rendition is rendered from by the same function that renders it, so a
// client lays out the box the image will fill. The byte size is not known
// before the rendition is first rendered and stays 0.
func EpisodePreviewImageFromRow(origin ImageOrigin, row dbmodels.ListEpisodePreviewImagesByEpisodeIDRow) *publiratypesv1.EpisodeImage {
	width, height := imageproc.EpisodePreviewSize(int(row.Width), int(row.Height))
	return &publiratypesv1.EpisodeImage{
		Id:           row.ID.String(),
		ImageUrl:     origin.imageURL("/images/episodes/%s/preview", row.ID.String()),
		ContentType:  imageproc.EpisodePreviewContentType,
		DisplayOrder: row.DisplayOrder,
		Width:        int32(width),
		Height:       int32(height),
	}
}

// EpisodeImageFromImageAndVariant is [EpisodeImageFromEpisodeImage] for a page
// that was just stored.
func EpisodeImageFromImageAndVariant(origin ImageOrigin, image dbmodels.EpisodeImage, variant dbmodels.EpisodeImageVariant, puzzle bool) *publiratypesv1.EpisodeImage {
	return &publiratypesv1.EpisodeImage{
		Id:            image.ID.String(),
		ImageUrl:      origin.imageURL("/images/episodes/%s", image.ID.String()) + episodeimagesettings.PageQuery(puzzle),
		ContentType:   variant.ContentType,
		FileSizeBytes: variant.FileSizeBytes,
		DisplayOrder:  image.DisplayOrder,
		Width:         variant.Width,
		Height:        variant.Height,
	}
}

// SeriesFromGetPublishedEpisodeForTenantRow builds the series an
// episode detail is read under. It carries the age rating so a client can
// interpose its confirmation before the body is shown, and fails on a stored
// rating this build does not know rather than reporting the episode as
// unrestricted. The eye-catch variants are the handler's to look up.
func SeriesFromGetPublishedEpisodeForTenantRow(row dbmodels.GetPublishedEpisodeForTenantRow) (*publiratypesv1.Series, error) {
	return Series(SeriesRow{
		ID:                     row.SeriesID,
		PublicID:               row.SeriesPublicID,
		Title:                  row.SeriesTitle,
		Locale:                 row.SeriesTitleLocale,
		AgeRating:              row.SeriesAgeRating,
		EyeCatchImageUpdatedAt: row.SeriesEyeCatchImageUpdatedAt,
	})
}

func CreatorFromRow(
	origin ImageOrigin,
	publicID string,
	name string,
	profileText string,
	iconImageID uuid.NullUUID,
	iconImageFileSizeBytes int64,
	iconImageUpdatedAt sql.NullTime,
) *publiratypesv1.Creator {
	creator := &publiratypesv1.Creator{
		PublicId:    publicID,
		Name:        name,
		ProfileText: profileText,
	}
	if iconImageID.Valid {
		creator.IconImageFileSizeBytes = iconImageFileSizeBytes
	}
	if iconImageUpdatedAt.Valid {
		creator.IconImageUpdatedAt = apitime.Format(iconImageUpdatedAt.Time)
	}
	if iconImageID.Valid {
		creator.IconImageUrl = CreatorIconURL(origin, iconImageID.UUID)
	}
	return creator
}

// CreatorIconURL is the image server route a creator's icon is served from.
func CreatorIconURL(origin ImageOrigin, iconImageID uuid.UUID) string {
	return origin.imageURL("/images/creators/%s", iconImageID.String())
}

// EpisodeCreditsByEpisodeID groups the credits of several episodes by the
// episode they are on. The query returns them in role priority order, so
// nothing here reorders them.
func EpisodeCreditsByEpisodeID(origin ImageOrigin, rows []dbmodels.ListEpisodeCreatorsByEpisodeIDsRow) (map[uuid.UUID][]*publiratypesv1.Creator, error) {
	credits := make(map[uuid.UUID][]*publiratypesv1.Creator)
	for _, row := range rows {
		// The icon's byte size is not on the credit read, the way it is not on
		// the series aggregate's: what a page needs to render the icon is its
		// URL and the instant it last changed.
		creator := CreatorFromRow(origin, row.PublicID, row.Name, row.ProfileText.String, row.IconImageID, 0, row.IconImageUpdatedAt)
		// A credit baked from one written before roles existed carries none,
		// and says so by leaving the field unset rather than by naming an
		// empty role.
		if row.RolePublicID.Valid {
			creator.Role = &publiratypesv1.CreatorRole{
				PublicId: row.RolePublicID.String,
				Name:     row.RoleName.String,
			}
		}
		source, err := CreatorCreditSourceFromStored(row.Source)
		if err != nil {
			return nil, err
		}
		creator.Source = source
		credits[row.EpisodeID] = append(credits[row.EpisodeID], creator)
	}
	return credits, nil
}

func Label(publicID, name string) *publiratypesv1.Label {
	return &publiratypesv1.Label{
		PublicId: publicID,
		Name:     name,
	}
}

func LabelWithImage(
	publicID string,
	name string,
	eyeCatchImageUpdatedAt sql.NullTime,
	eyeCatchImageVariants []*publiratypesv1.SeriesEyeCatchVariant,
) *publiratypesv1.Label {
	label := Label(publicID, name)
	if eyeCatchImageUpdatedAt.Valid {
		label.EyeCatchImageUpdatedAt = apitime.Format(eyeCatchImageUpdatedAt.Time)
	}
	if len(eyeCatchImageVariants) > 0 {
		label.EyeCatchImageVariants = eyeCatchImageVariants
	}
	return label
}

// TenantTheme carries its branding images the way Series carries its eye-catch:
// the image's updated_at plus its variants, with the served URL built here. A
// tenant that has not uploaded one has no variants, which is how a caller tells
// "unset" from "set".
func TenantThemeFromGetRow(
	row dbmodels.GetTenantThemeByTenantIDRow,
	iconVariants []*publiratypesv1.TenantImageVariant,
	logoVariants []*publiratypesv1.TenantImageVariant,
	signInVariants []*publiratypesv1.TenantImageVariant,
) *publiratypesv1.TenantTheme {
	theme := &publiratypesv1.TenantTheme{
		PrimaryColor:               row.PrimaryColor,
		SecondaryColor:             row.SecondaryColor,
		AccentColor:                row.AccentColor,
		BackgroundColor:            row.BackgroundColor,
		ForegroundColor:            row.ForegroundColor,
		SurfaceColor:               row.SurfaceColor,
		SurfaceForegroundColor:     row.SurfaceForegroundColor,
		CardColor:                  row.CardColor,
		CardForegroundColor:        row.CardForegroundColor,
		PopoverColor:               row.PopoverColor,
		PopoverForegroundColor:     row.PopoverForegroundColor,
		PrimaryForegroundColor:     row.PrimaryForegroundColor,
		SecondaryForegroundColor:   row.SecondaryForegroundColor,
		AccentForegroundColor:      row.AccentForegroundColor,
		MutedColor:                 row.MutedColor,
		MutedForegroundColor:       row.MutedForegroundColor,
		BorderColor:                row.BorderColor,
		InputColor:                 row.InputColor,
		RingColor:                  row.RingColor,
		SuccessColor:               row.SuccessColor,
		SuccessForegroundColor:     row.SuccessForegroundColor,
		WarningColor:               row.WarningColor,
		WarningForegroundColor:     row.WarningForegroundColor,
		DestructiveColor:           row.DestructiveColor,
		DestructiveForegroundColor: row.DestructiveForegroundColor,
		InfoColor:                  row.InfoColor,
		InfoForegroundColor:        row.InfoForegroundColor,
		SerifFontFamily:            row.SerifFontFamily,
		SansFontFamily:             row.SansFontFamily,
	}
	if row.IconImageUpdatedAt.Valid {
		theme.IconImageUpdatedAt = apitime.Format(row.IconImageUpdatedAt.Time)
	}
	if len(iconVariants) > 0 {
		theme.IconImageVariants = iconVariants
	}
	if row.LogoImageUpdatedAt.Valid {
		theme.LogoImageUpdatedAt = apitime.Format(row.LogoImageUpdatedAt.Time)
	}
	if len(logoVariants) > 0 {
		theme.LogoImageVariants = logoVariants
	}
	if row.SignInImageUpdatedAt.Valid {
		theme.SignInImageUpdatedAt = apitime.Format(row.SignInImageUpdatedAt.Time)
	}
	if len(signInVariants) > 0 {
		theme.SignInImageVariants = signInVariants
	}
	return theme
}

func TenantThemePaletteFromDarkRow(row dbmodels.TenantThemeDark) *publiratypesv1.TenantThemePalette {
	return &publiratypesv1.TenantThemePalette{
		PrimaryColor:               row.PrimaryColor,
		SecondaryColor:             row.SecondaryColor,
		AccentColor:                row.AccentColor,
		BackgroundColor:            row.BackgroundColor,
		ForegroundColor:            row.ForegroundColor,
		SurfaceColor:               row.SurfaceColor,
		SurfaceForegroundColor:     row.SurfaceForegroundColor,
		CardColor:                  row.CardColor,
		CardForegroundColor:        row.CardForegroundColor,
		PopoverColor:               row.PopoverColor,
		PopoverForegroundColor:     row.PopoverForegroundColor,
		PrimaryForegroundColor:     row.PrimaryForegroundColor,
		SecondaryForegroundColor:   row.SecondaryForegroundColor,
		AccentForegroundColor:      row.AccentForegroundColor,
		MutedColor:                 row.MutedColor,
		MutedForegroundColor:       row.MutedForegroundColor,
		BorderColor:                row.BorderColor,
		InputColor:                 row.InputColor,
		RingColor:                  row.RingColor,
		SuccessColor:               row.SuccessColor,
		SuccessForegroundColor:     row.SuccessForegroundColor,
		WarningColor:               row.WarningColor,
		WarningForegroundColor:     row.WarningForegroundColor,
		DestructiveColor:           row.DestructiveColor,
		DestructiveForegroundColor: row.DestructiveForegroundColor,
		InfoColor:                  row.InfoColor,
		InfoForegroundColor:        row.InfoForegroundColor,
	}
}

// TenantImageVariantsByImageID groups the variants of the branding images by
// the image they belong to, so one read of tenant_image_variants serves every
// slot of the theme.
func TenantImageVariantsByImageID(
	origin ImageOrigin,
	rows []dbmodels.ListTenantImageVariantsByImageIDsRow,
) map[uuid.UUID][]*publiratypesv1.TenantImageVariant {
	byImageID := make(map[uuid.UUID][]*publiratypesv1.TenantImageVariant, len(rows))
	for _, row := range rows {
		byImageID[row.TenantImageID] = append(byImageID[row.TenantImageID], &publiratypesv1.TenantImageVariant{
			Label:         row.Label,
			VariantType:   row.VariantType,
			Url:           TenantImageURL(origin, row.TenantImageID, row.VariantType),
			ContentType:   row.ContentType,
			Width:         row.Width,
			Height:        row.Height,
			FileSizeBytes: row.FileSizeBytes,
		})
	}
	return byImageID
}

// EyeCatchVariantURL is the image server route for one delivered size of an
// eye-catch ratio. version is that size's own row. Replacing a ratio stores
// new rows, so the URLs of the ratio that was replaced change, and a ratio
// that was left alone keeps the row — and the URL — it had. The image server
// does not read version. It is there so a cache holding the previous response
// cannot serve that response for the new image. A request for the previous
// URL still resolves to whatever that ratio holds now.
func EyeCatchVariantURL(origin ImageOrigin, collection string, imageID uuid.UUID, variantType string, width int32, version uuid.UUID) string {
	return origin.imageURL("/images/%s/%s/%s/%d?v=%s", collection, imageID.String(), variantType, width, version.String())
}

// EyeCatchVariants answers the stored variants of an owner's images, grouped
// by image as ownerimages.Load reads them, as the messages a response
// carries, each with the URL its collection delivers it at.
func EyeCatchVariants(origin ImageOrigin, collection string, byImageID map[uuid.UUID][]ownerimages.Variant) map[uuid.UUID][]*publiratypesv1.SeriesEyeCatchVariant {
	mapped := make(map[uuid.UUID][]*publiratypesv1.SeriesEyeCatchVariant, len(byImageID))
	for imageID, variants := range byImageID {
		items := make([]*publiratypesv1.SeriesEyeCatchVariant, 0, len(variants))
		for _, variant := range variants {
			items = append(items, &publiratypesv1.SeriesEyeCatchVariant{
				Label:         variant.Label,
				VariantType:   variant.VariantType,
				Url:           EyeCatchVariantURL(origin, collection, imageID, variant.VariantType, variant.Width, variant.ID),
				ContentType:   variant.ContentType,
				Width:         variant.Width,
				Height:        variant.Height,
				FileSizeBytes: variant.FileSizeBytes,
			})
		}
		mapped[imageID] = items
	}
	return mapped
}

// TenantImageURL is the image server route a stored tenant image is served
// from, keyed by what the image is for the same way the series route is keyed
// by aspect ratio. A replace stores a new image, so this URL changes on its own
// and needs no cache-busting query. Callers that want a smaller rendition add
// the image server's own `w` parameter; nothing is pre-generated per size.
func TenantImageURL(origin ImageOrigin, tenantImageID uuid.UUID, variantType string) string {
	return origin.imageURL("/images/tenants/%s/%s", tenantImageID.String(), variantType)
}

// UserIcon is the icon one account elects, as a response that names the
// account carries it. The zero value is an account that shows none.
type UserIcon struct {
	UpdatedAt string
	// PresetID is the id of the tenant's preset the icon is, and empty for an
	// image the account uploaded.
	PresetID string
	Variants []*publiratypesv1.UserIconVariant
}

// UserIconsByUserID groups the stored variants of the icons several accounts
// elect by the account that elects them. The query returns them largest
// first, so nothing here reorders them.
//
// Every variant is served at the icon's one URL: image-server answers an icon
// with its largest variant and scales it for each size a page asks for, so the
// URL names the icon rather than the rendition.
func UserIconsByUserID(origin ImageOrigin, rows []dbmodels.ListUserIconVariantsByUserIDsRow) map[uuid.UUID]UserIcon {
	icons := make(map[uuid.UUID]UserIcon)
	for _, row := range rows {
		icon := icons[row.UserID]
		icon.UpdatedAt = apitime.Format(row.UpdatedAt)
		url := origin.imageURL("/images/users/%s", row.IconID.String())
		if row.Preset {
			icon.PresetID = row.IconID.String()
			url = readerIconPresetURL(origin, row.IconID)
		}
		icon.Variants = append(icon.Variants, &publiratypesv1.UserIconVariant{
			Label:         row.Label,
			Url:           url,
			ContentType:   row.ContentType,
			Width:         row.Width,
			Height:        row.Height,
			FileSizeBytes: row.FileSizeBytes,
		})
		icons[row.UserID] = icon
	}
	return icons
}

// ReaderIconPresets groups the stored variants of a tenant's presets by
// preset, in the order the query returns them: oldest preset first, and each
// preset's variants largest first.
func ReaderIconPresets(origin ImageOrigin, rows []dbmodels.ListReaderIconPresetVariantsRow) []*publiratypesv1.ReaderIconPreset {
	presets := []*publiratypesv1.ReaderIconPreset{}
	for _, row := range rows {
		id := row.ReaderIconPresetID.String()
		if len(presets) == 0 || presets[len(presets)-1].Id != id {
			presets = append(presets, &publiratypesv1.ReaderIconPreset{
				Id:        id,
				CreatedAt: apitime.Format(row.CreatedAt),
			})
		}
		preset := presets[len(presets)-1]
		preset.Variants = append(preset.Variants, &publiratypesv1.UserIconVariant{
			Label:         row.Label,
			Url:           readerIconPresetURL(origin, row.ReaderIconPresetID),
			ContentType:   row.ContentType,
			Width:         row.Width,
			Height:        row.Height,
			FileSizeBytes: row.FileSizeBytes,
		})
	}
	return presets
}

func readerIconPresetURL(origin ImageOrigin, presetID uuid.UUID) string {
	return origin.imageURL("/images/reader-icon-presets/%s", presetID.String())
}
