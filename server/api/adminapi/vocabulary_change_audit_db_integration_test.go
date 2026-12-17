package adminapi

import (
	"context"
	"slices"
	"strings"
	"testing"

	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// vocabularyChangeAuditFixture is a tenant with an admin, the creator roles a
// new tenant starts with, and three genres: one to rename, one named in a
// second locale, and one to delete.
type vocabularyChangeAuditFixture struct {
	env        *adminDBEnv
	admin      adminDBTenant
	roles      []*publirattypesv1.CreatorRole
	renamed    testutil.Genre
	translated testutil.Genre
	unused     testutil.Genre
}

func newVocabularyChangeAuditFixture(t *testing.T) *vocabularyChangeAuditFixture {
	t.Helper()

	env := newChangeAuditDBEnv(t)
	admin := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAADMIN01", "admin@tenant-a.example.com")
	tenantID := admin.Tenant.ID
	translated := env.PG.SeedGenre(t, tenantID, testutil.GenreSeed{PublicID: "GENRE02", Name: "Kaiki", DisplayOrder: 2})
	env.PG.SeedGenreTranslation(t, tenantID, translated.ID, "en", "Horror")
	return &vocabularyChangeAuditFixture{
		env:        env,
		admin:      admin,
		roles:      listCreatorRoles(t, env.creatorRoleClient(), admin),
		renamed:    env.PG.SeedGenre(t, tenantID, testutil.GenreSeed{PublicID: "GENRE01", Name: "Fantasy", DisplayOrder: 1}),
		translated: translated,
		unused:     env.PG.SeedGenre(t, tenantID, testutil.GenreSeed{PublicID: "GENRE03", Name: "Romance", DisplayOrder: 3}),
	}
}

// reversedIDs answers the IDs of records as they are listed, and the same IDs
// in the reverse order, which is the reorder a test asks for.
func reversedIDs[T interface{ GetId() string }](records []T) (listed, reversed []string) {
	for _, record := range records {
		listed = append(listed, record.GetId())
	}
	reversed = slices.Clone(listed)
	slices.Reverse(reversed)
	return listed, reversed
}

// changeAll makes every creator role and genre write once, and answers each
// RPC's error by its name and the public ID of what each create made.
func (f *vocabularyChangeAuditFixture) changeAll(t *testing.T) (map[string]error, map[string]string) {
	t.Helper()

	ctx := testutil.WithBearer(context.Background(), f.admin.token())
	tenant := f.admin.tenantContext()
	roles := f.env.creatorRoleClient()
	genres := f.env.genreClient()
	errs := map[string]error{}
	created := map[string]string{}

	createdRole, err := roles.CreateCreatorRole(ctx, &publiraadminv1.CreateCreatorRoleRequest{Tenant: tenant, Name: "Letterer"})
	errs["CreateCreatorRole"], created["CreateCreatorRole"] = err, createdRole.GetCreatorRole().GetPublicId()
	_, errs["UpdateCreatorRole"] = roles.UpdateCreatorRole(ctx, &publiraadminv1.UpdateCreatorRoleRequest{Tenant: tenant, CreatorRoleId: f.roles[0].Id, Name: "Lead author"})
	expectedRoles, reorderedRoles := reversedIDs(listCreatorRoles(t, roles, f.admin))
	_, errs["ReorderCreatorRoles"] = roles.ReorderCreatorRoles(ctx, &publiraadminv1.ReorderCreatorRolesRequest{Tenant: tenant, CreatorRoleIds: reorderedRoles, ExpectedCreatorRoleIds: expectedRoles})
	_, errs["DeleteCreatorRole"] = roles.DeleteCreatorRole(ctx, &publiraadminv1.DeleteCreatorRoleRequest{Tenant: tenant, CreatorRoleId: f.roles[1].Id})

	createdGenre, err := genres.CreateGenre(ctx, &publiraadminv1.CreateGenreRequest{Tenant: tenant, Name: "Mystery"})
	errs["CreateGenre"], created["CreateGenre"] = err, createdGenre.GetGenre().GetPublicId()
	_, errs["UpdateGenre"] = genres.UpdateGenre(ctx, &publiraadminv1.UpdateGenreRequest{Tenant: tenant, GenreId: f.renamed.ID.String(), Name: "High Fantasy"})
	expectedGenres, reorderedGenres := reversedIDs(listGenres(t, genres, f.admin))
	_, errs["ReorderGenres"] = genres.ReorderGenres(ctx, &publiraadminv1.ReorderGenresRequest{Tenant: tenant, GenreIds: reorderedGenres, ExpectedGenreIds: expectedGenres})
	_, errs["DeleteGenreTranslation"] = genres.DeleteGenreTranslation(ctx, &publiraadminv1.DeleteGenreTranslationRequest{Tenant: tenant, GenreId: f.translated.ID.String(), Locale: "en"})
	_, errs["DeleteGenre"] = genres.DeleteGenre(ctx, &publiraadminv1.DeleteGenreRequest{Tenant: tenant, GenreId: f.unused.ID.String()})
	return errs, created
}

// vocabulary is the tenant's creator roles and genres as the console lists
// them, in order, with every name each holds.
func (f *vocabularyChangeAuditFixture) vocabulary(t *testing.T) []string {
	t.Helper()

	var listed []string
	for _, role := range listCreatorRoles(t, f.env.creatorRoleClient(), f.admin) {
		listed = append(listed, "role "+role.PublicId+" "+role.Name)
	}
	for _, genre := range listGenres(t, f.env.genreClient(), f.admin) {
		listed = append(listed, "genre "+genre.PublicId+" "+strings.Join(genreTranslationNames(genre.Translations), ","))
	}
	return listed
}

// Every creator role and genre write lands its entry with nothing from the
// recorder.
func TestDBVocabularyWritesWriteTheirEntryWithTheChange(t *testing.T) {
	t.Parallel()

	f := newVocabularyChangeAuditFixture(t)
	errs, created := f.changeAll(t)
	for name, err := range errs {
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}

	tenantPublicID := f.admin.Tenant.PublicID
	f.env.wantChangeAuditEntry(t, f.admin, "creator_role_created", created["CreateCreatorRole"])
	f.env.wantChangeAuditEntry(t, f.admin, "creator_role_updated", f.roles[0].PublicId)
	f.env.wantChangeAuditEntry(t, f.admin, "creator_roles_reordered", tenantPublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "creator_role_deleted", f.roles[1].PublicId)
	f.env.wantChangeAuditEntry(t, f.admin, "genre_created", created["CreateGenre"])
	f.env.wantChangeAuditEntry(t, f.admin, "genre_updated", f.renamed.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "genres_reordered", tenantPublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "genre_translation_deleted", f.translated.PublicID)
	f.env.wantChangeAuditEntry(t, f.admin, "genre_deleted", f.unused.PublicID)
}

// A creator role or genre write whose entry cannot be written changes nothing.
func TestDBVocabularyWritesRollBackWhenTheirEntryCannotBeWritten(t *testing.T) {
	t.Parallel()

	f := newVocabularyChangeAuditFixture(t)
	before := f.vocabulary(t)
	f.env.refuseAuditEntries(t)
	errs, _ := f.changeAll(t)
	for name, err := range errs {
		wantInternalWithoutEntry(t, name, err)
	}

	if after := f.vocabulary(t); !slices.Equal(after, before) {
		t.Errorf("vocabulary = %v, want it as it was: %v", after, before)
	}
}
