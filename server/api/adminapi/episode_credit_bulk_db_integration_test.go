package adminapi

import (
	"context"
	"slices"
	"testing"

	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/internal/creatorroles"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
	"github.com/publira/publira/server/internal/testutil"
)

// bulkCreditFixture is a series with a team and a run of episodes baked from
// it, which is the shape every range edit acts on.
type bulkCreditFixture struct {
	tenant   adminDBTenant
	series   testutil.Series
	episodes []string
	roles    map[string]testutil.CreatorRole
	creators map[string]testutil.Creator
}

// seedSeriesRun credits the series to one person per named role and creates
// episodeCount episodes from it. The episodes come back in the order they were
// created, which is the order the console's range picker composes.
func seedSeriesRun(t *testing.T, env *adminDBEnv, credited map[string]string, episodeCount int) bulkCreditFixture {
	t.Helper()

	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	series := env.PG.SeedSeries(t, tenant.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIESA00001", Title: "Long Running Series"})
	roles := make(map[string]testutil.CreatorRole, len(creatorroles.Defaults))
	for _, role := range creatorroles.Defaults {
		roles[role.Name] = env.PG.CreatorRoleByName(t, tenant.Tenant.ID, role.Name)
	}
	fixture := bulkCreditFixture{
		tenant:   tenant,
		series:   series,
		roles:    roles,
		creators: make(map[string]testutil.Creator, len(credited)),
	}
	for roleName, creatorName := range credited {
		creator := env.PG.SeedCreator(t, tenant.Tenant.ID, testutil.CreatorSeed{Name: creatorName})
		env.PG.SeedSeriesCreator(t, tenant.Tenant.ID, series.ID, creator.ID, roleName)
		fixture.creators[creatorName] = creator
	}
	fixture.episodes = seedMoreEpisodes(t, env, fixture, episodeCount)
	return fixture
}

// seedMoreEpisodes adds episodes to the fixture's series, which is also how a
// test arranges episodes baked from a different team than the ones before them.
func seedMoreEpisodes(t *testing.T, env *adminDBEnv, fixture bulkCreditFixture, count int) []string {
	t.Helper()

	episodes := make([]string, 0, count)
	for range count {
		created, err := env.seriesClient().CreateEpisode(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.CreateEpisodeRequest{
			Tenant:   fixture.tenant.tenantContext(),
			SeriesId: fixture.series.ID.String(),
			Title:    "Chapter",
		})
		if err != nil {
			t.Fatalf("CreateEpisode: %v", err)
		}
		episodes = append(episodes, created.Episode.PublicId)
	}
	return episodes
}

// seedCreator adds someone who is not on the series' standing team — a
// successor, a guest, a person left off when the series was created — and keeps
// them where credit can find them by name.
func (f bulkCreditFixture) seedCreator(t *testing.T, env *adminDBEnv, name string) {
	t.Helper()

	f.creators[name] = env.PG.SeedCreator(t, f.tenant.Tenant.ID, testutil.CreatorSeed{Name: name})
}

// credit names one (creator, role) pair the way a request carries it, by the
// name the person was seeded under, so a test says who it means rather than
// carrying public IDs around.
func (f bulkCreditFixture) credit(t *testing.T, creatorName, roleName string) *publiraadminv1.EpisodeCreatorCredit {
	t.Helper()

	creator, ok := f.creators[creatorName]
	if !ok {
		t.Fatalf("no creator named %q was seeded", creatorName)
	}
	return &publiraadminv1.EpisodeCreatorCredit{
		CreatorId: creator.ID.String(),
		RoleId:    f.roles[roleName].ID.String(),
	}
}

// creditEpisodeWithAGuest adds one credit to a single episode through the
// per-episode editor. That is what makes the episode's set differ from the
// series', and the row it writes is the episode's own.
func creditEpisodeWithAGuest(t *testing.T, env *adminDBEnv, fixture bulkCreditFixture, episodePublicID string, guest *publiraadminv1.EpisodeCreatorCredit) {
	t.Helper()

	listed, err := env.seriesClient().ListEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.ListEpisodeCreditsRequest{
		Tenant:    fixture.tenant.tenantContext(),
		EpisodeId: env.episodeID(t, episodePublicID),
	})
	if err != nil {
		t.Fatalf("ListEpisodeCredits: %v", err)
	}
	credits := make([]*publiraadminv1.EpisodeCreatorCredit, 0, len(listed.CreatorCredits)+1)
	for _, credit := range listed.CreatorCredits {
		credits = append(credits, &publiraadminv1.EpisodeCreatorCredit{
			CreatorId: credit.GetCreatorId(),
			RoleId:    credit.GetRoleId(),
		})
	}
	credits = append(credits, guest)
	if _, err := env.seriesClient().ReplaceEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.ReplaceEpisodeCreditsRequest{
		Tenant:         fixture.tenant.tenantContext(),
		EpisodeId:      env.episodeID(t, episodePublicID),
		CreatorCredits: credits,
	}); err != nil {
		t.Fatalf("ReplaceEpisodeCredits to add the guest: %v", err)
	}
}

// unchangedReasons reads the response's skip list as episode ID → reason, which is
// what a test about what the operation passed over compares.
func unchangedReasons(unchanged []*publiraadminv1.UnchangedEpisodeCredit) map[string]publiraadminv1.EpisodeCreditUnchangedReason {
	reasons := make(map[string]publiraadminv1.EpisodeCreditUnchangedReason, len(unchanged))
	for _, episode := range unchanged {
		reasons[episode.EpisodeId] = episode.Reason
	}
	return reasons
}

// The team change the whole feature is for: the artist is replaced across
// eleven episodes, and the episode that also credits a guest is changed like
// every other one while the guest stays where they were credited.
func TestDBBulkEditEpisodeCreditsReplacesTheArtistAcrossTheRange(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := seedSeriesRun(t, env, map[string]string{
		creatorroles.Defaults[0].Name: "Aoi Sakura",
		creatorroles.Defaults[1].Name: "Ren Takahashi",
	}, 11)
	fixture.seedCreator(t, env, "Kaoru Ito")
	fixture.seedCreator(t, env, "Hana Kubo")
	creditEpisodeWithAGuest(t, env, fixture, fixture.episodes[6], fixture.credit(t, "Kaoru Ito", creatorroles.Defaults[3].Name))

	edited, err := env.seriesClient().BulkEditEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.BulkEditEpisodeCreditsRequest{
		Tenant:     fixture.tenant.tenantContext(),
		SeriesId:   fixture.series.ID.String(),
		EpisodeIds: env.episodeIDs(t, fixture.episodes),
		Operation: &publiraadminv1.BulkEditEpisodeCreditsRequest_Replace{
			Replace: &publiraadminv1.ReplaceEpisodeCreditOperation{
				From: fixture.credit(t, "Ren Takahashi", creatorroles.Defaults[1].Name),
				To:   fixture.credit(t, "Hana Kubo", creatorroles.Defaults[1].Name),
			},
		},
	})
	if err != nil {
		t.Fatalf("BulkEditEpisodeCredits: %v", err)
	}
	if !slices.Equal(edited.ChangedEpisodeIds, env.episodeIDs(t, fixture.episodes)) {
		t.Fatalf("changed = %v, want all eleven episodes in the order they were listed, %v", edited.ChangedEpisodeIds, env.episodeIDs(t, fixture.episodes))
	}
	if len(edited.UnchangedEpisodes) != 0 {
		t.Fatalf("unchanged = %v, want none", unchangedReasons(edited.UnchangedEpisodes))
	}

	listed, err := env.seriesClient().ListEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.ListEpisodeCreditsRequest{
		Tenant:    fixture.tenant.tenantContext(),
		EpisodeId: env.episodeID(t, fixture.episodes[6]),
	})
	if err != nil {
		t.Fatalf("ListEpisodeCredits of the guest episode: %v", err)
	}
	want := []string{
		"Aoi Sakura / " + creatorroles.Defaults[0].Name,
		"Hana Kubo / " + creatorroles.Defaults[1].Name,
		"Kaoru Ito / " + creatorroles.Defaults[3].Name,
	}
	if got := creditedNames(listed.Creators); !slices.Equal(got, want) {
		t.Fatalf("credits of the guest episode = %v, want the new artist with the guest still there, %v", got, want)
	}
	if sources := creditSources(t, env, fixture.episodes[6]); sources["Kaoru Ito"] != "episode" {
		t.Fatalf("the guest credit has source %q, want episode", sources["Kaoru Ito"])
	}
}

// Episodes the credit never reached come back as skips with a reason, so an
// editor sees that a removal covered fewer episodes than the range they picked.
func TestDBBulkEditEpisodeCreditsReportsTheEpisodesThatNeverHadTheCredit(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := seedSeriesRun(t, env, map[string]string{
		creatorroles.Defaults[0].Name: "Aoi Sakura",
		creatorroles.Defaults[2].Name: "Yuki Mori",
	}, 3)

	// The writer leaves the series, so the two episodes created afterwards are
	// never credited to them.
	if _, err := env.seriesClient().UpdateSeries(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.UpdateSeriesRequest{
		Tenant:   fixture.tenant.tenantContext(),
		SeriesId: fixture.series.ID.String(),
		Title:    "Long Running Series",
		CreatorCredits: []*publiraadminv1.SeriesCreatorCredit{{
			CreatorId: fixture.creators["Aoi Sakura"].ID.String(),
			RoleId:    fixture.roles[creatorroles.Defaults[0].Name].ID.String(),
		}},
	}); err != nil {
		t.Fatalf("UpdateSeries: %v", err)
	}
	later := seedMoreEpisodes(t, env, fixture, 2)

	edited, err := env.seriesClient().BulkEditEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.BulkEditEpisodeCreditsRequest{
		Tenant:     fixture.tenant.tenantContext(),
		SeriesId:   fixture.series.ID.String(),
		EpisodeIds: env.episodeIDs(t, append(slices.Clone(fixture.episodes), later...)),
		Operation: &publiraadminv1.BulkEditEpisodeCreditsRequest_Remove{
			Remove: &publiraadminv1.RemoveEpisodeCreditOperation{
				Credit: fixture.credit(t, "Yuki Mori", creatorroles.Defaults[2].Name),
			},
		},
	})
	if err != nil {
		t.Fatalf("BulkEditEpisodeCredits: %v", err)
	}
	if !slices.Equal(edited.ChangedEpisodeIds, env.episodeIDs(t, fixture.episodes)) {
		t.Fatalf("changed = %v, want the three episodes the writer was credited on, %v", edited.ChangedEpisodeIds, env.episodeIDs(t, fixture.episodes))
	}
	reasons := unchangedReasons(edited.UnchangedEpisodes)
	if len(reasons) != len(later) {
		t.Fatalf("unchanged = %v, want exactly the two episodes created after the writer left", reasons)
	}
	for _, episodePublicID := range later {
		if reasons[env.episodeID(t, episodePublicID)] != publiraadminv1.EpisodeCreditUnchangedReason_EPISODE_CREDIT_UNCHANGED_REASON_NOT_CREDITED {
			t.Fatalf("episode %q reported %v, want not_credited", episodePublicID, reasons[env.episodeID(t, episodePublicID)])
		}
	}
}

// A credit written on the episode itself is a deliberate deviation, so a range
// edit passes over it and says which of the two kinds of skip it was.
func TestDBBulkEditEpisodeCreditsLeavesACreditWrittenOnTheEpisode(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := seedSeriesRun(t, env, map[string]string{
		creatorroles.Defaults[0].Name: "Aoi Sakura",
	}, 3)
	fixture.seedCreator(t, env, "Kaoru Ito")
	guest := fixture.credit(t, "Kaoru Ito", creatorroles.Defaults[3].Name)
	creditEpisodeWithAGuest(t, env, fixture, fixture.episodes[1], guest)

	edited, err := env.seriesClient().BulkEditEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.BulkEditEpisodeCreditsRequest{
		Tenant:     fixture.tenant.tenantContext(),
		SeriesId:   fixture.series.ID.String(),
		EpisodeIds: env.episodeIDs(t, fixture.episodes),
		Operation: &publiraadminv1.BulkEditEpisodeCreditsRequest_Remove{
			Remove: &publiraadminv1.RemoveEpisodeCreditOperation{Credit: guest},
		},
	})
	if err != nil {
		t.Fatalf("BulkEditEpisodeCredits: %v", err)
	}
	if len(edited.ChangedEpisodeIds) != 0 {
		t.Fatalf("changed = %v, want none: the only matching credit is the episode's own", edited.ChangedEpisodeIds)
	}
	reasons := unchangedReasons(edited.UnchangedEpisodes)
	if reasons[env.episodeID(t, fixture.episodes[1])] != publiraadminv1.EpisodeCreditUnchangedReason_EPISODE_CREDIT_UNCHANGED_REASON_CREDITED_ON_THE_EPISODE {
		t.Fatalf("the guest episode reported %v, want credited_on_the_episode", reasons[env.episodeID(t, fixture.episodes[1])])
	}
	if reasons[env.episodeID(t, fixture.episodes[0])] != publiraadminv1.EpisodeCreditUnchangedReason_EPISODE_CREDIT_UNCHANGED_REASON_NOT_CREDITED {
		t.Fatalf("an episode that never credited the guest reported %v, want not_credited", reasons[env.episodeID(t, fixture.episodes[0])])
	}

	listed, err := env.seriesClient().ListEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.ListEpisodeCreditsRequest{
		Tenant:    fixture.tenant.tenantContext(),
		EpisodeId: env.episodeID(t, fixture.episodes[1]),
	})
	if err != nil {
		t.Fatalf("ListEpisodeCredits: %v", err)
	}
	want := []string{
		"Aoi Sakura / " + creatorroles.Defaults[0].Name,
		"Kaoru Ito / " + creatorroles.Defaults[3].Name,
	}
	if got := creditedNames(listed.Creators); !slices.Equal(got, want) {
		t.Fatalf("credits of the guest episode = %v, want the guest still credited, %v", got, want)
	}
}

// A writer left off the series when it was created is added to every episode of
// the range, and an episode that already credits them is a skip rather than a
// duplicate.
func TestDBBulkEditEpisodeCreditsAddsTheCreditWhereItIsMissing(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := seedSeriesRun(t, env, map[string]string{
		creatorroles.Defaults[0].Name: "Aoi Sakura",
	}, 3)
	fixture.seedCreator(t, env, "Yuki Mori")
	forgotten := fixture.credit(t, "Yuki Mori", creatorroles.Defaults[2].Name)
	creditEpisodeWithAGuest(t, env, fixture, fixture.episodes[0], forgotten)

	edited, err := env.seriesClient().BulkEditEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.BulkEditEpisodeCreditsRequest{
		Tenant:     fixture.tenant.tenantContext(),
		SeriesId:   fixture.series.ID.String(),
		EpisodeIds: env.episodeIDs(t, fixture.episodes),
		Operation: &publiraadminv1.BulkEditEpisodeCreditsRequest_Add{
			Add: &publiraadminv1.AddEpisodeCreditOperation{Credit: forgotten},
		},
	})
	if err != nil {
		t.Fatalf("BulkEditEpisodeCredits: %v", err)
	}
	if want := env.episodeIDs(t, fixture.episodes[1:]); !slices.Equal(edited.ChangedEpisodeIds, want) {
		t.Fatalf("changed = %v, want the two episodes that did not credit the writer, %v", edited.ChangedEpisodeIds, want)
	}
	reasons := unchangedReasons(edited.UnchangedEpisodes)
	if reasons[env.episodeID(t, fixture.episodes[0])] != publiraadminv1.EpisodeCreditUnchangedReason_EPISODE_CREDIT_UNCHANGED_REASON_ALREADY_CREDITED {
		t.Fatalf("the episode that already credited the writer reported %v, want already_credited", reasons[env.episodeID(t, fixture.episodes[0])])
	}

	listed, err := env.seriesClient().ListEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.ListEpisodeCreditsRequest{
		Tenant:    fixture.tenant.tenantContext(),
		EpisodeId: env.episodeID(t, fixture.episodes[2]),
	})
	if err != nil {
		t.Fatalf("ListEpisodeCredits: %v", err)
	}
	want := []string{
		"Aoi Sakura / " + creatorroles.Defaults[0].Name,
		"Yuki Mori / " + creatorroles.Defaults[2].Name,
	}
	if got := creditedNames(listed.Creators); !slices.Equal(got, want) {
		t.Fatalf("credits after the add = %v, want %v", got, want)
	}
	// The added row is the series' own, so a later range edit can move it
	// again — which is the whole reason a range edit writes that provenance.
	if sources := creditSources(t, env, fixture.episodes[2]); sources["Yuki Mori"] != "series" {
		t.Fatalf("the added credit has source %q, want series", sources["Yuki Mori"])
	}
}

// A replace whose destination is already credited on an episode of the range is
// refused before anything is written, rather than reaching the unique
// constraint with an error naming neither the episode nor the remedy.
func TestDBBulkEditEpisodeCreditsRefusesAReplaceThatWouldCreditTwice(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := seedSeriesRun(t, env, map[string]string{
		creatorroles.Defaults[0].Name: "Aoi Sakura",
		creatorroles.Defaults[1].Name: "Ren Takahashi",
	}, 3)

	_, err := env.seriesClient().BulkEditEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.BulkEditEpisodeCreditsRequest{
		Tenant:     fixture.tenant.tenantContext(),
		SeriesId:   fixture.series.ID.String(),
		EpisodeIds: env.episodeIDs(t, fixture.episodes),
		Operation: &publiraadminv1.BulkEditEpisodeCreditsRequest_Replace{
			Replace: &publiraadminv1.ReplaceEpisodeCreditOperation{
				From: fixture.credit(t, "Ren Takahashi", creatorroles.Defaults[1].Name),
				To:   fixture.credit(t, "Aoi Sakura", creatorroles.Defaults[0].Name),
			},
		},
	})
	if connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("BulkEditEpisodeCredits: err = %v, want failed_precondition", err)
	}

	listed, listErr := env.seriesClient().ListEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.ListEpisodeCreditsRequest{
		Tenant:    fixture.tenant.tenantContext(),
		EpisodeId: env.episodeID(t, fixture.episodes[0]),
	})
	if listErr != nil {
		t.Fatalf("ListEpisodeCredits: %v", listErr)
	}
	want := []string{
		"Aoi Sakura / " + creatorroles.Defaults[0].Name,
		"Ren Takahashi / " + creatorroles.Defaults[1].Name,
	}
	if got := creditedNames(listed.Creators); !slices.Equal(got, want) {
		t.Fatalf("credits after the refusal = %v, want them untouched, %v", got, want)
	}
}

// The range names episodes of one series. An episode of another series is a
// range the console could not have composed, so the whole request is refused
// rather than partly applied.
func TestDBBulkEditEpisodeCreditsRefusesAnEpisodeOfAnotherSeries(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := seedSeriesRun(t, env, map[string]string{
		creatorroles.Defaults[0].Name: "Aoi Sakura",
	}, 2)
	other := env.PG.SeedSeries(t, fixture.tenant.Tenant.ID, testutil.SeriesSeed{PublicID: "SERIESB00001", Title: "Another Series"})
	elsewhere, err := env.seriesClient().CreateEpisode(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.CreateEpisodeRequest{
		Tenant:   fixture.tenant.tenantContext(),
		SeriesId: other.ID.String(),
		Title:    "Chapter One",
	})
	if err != nil {
		t.Fatalf("CreateEpisode on the other series: %v", err)
	}

	_, err = env.seriesClient().BulkEditEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.BulkEditEpisodeCreditsRequest{
		Tenant:     fixture.tenant.tenantContext(),
		SeriesId:   fixture.series.ID.String(),
		EpisodeIds: env.episodeIDs(t, append(slices.Clone(fixture.episodes), elsewhere.Episode.PublicId)),
		Operation: &publiraadminv1.BulkEditEpisodeCreditsRequest_Remove{
			Remove: &publiraadminv1.RemoveEpisodeCreditOperation{
				Credit: fixture.credit(t, "Aoi Sakura", creatorroles.Defaults[0].Name),
			},
		},
	})
	if connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("BulkEditEpisodeCredits: err = %v, want invalid_argument", err)
	}

	listed, listErr := env.seriesClient().ListEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.ListEpisodeCreditsRequest{
		Tenant:    fixture.tenant.tenantContext(),
		EpisodeId: env.episodeID(t, fixture.episodes[0]),
	})
	if listErr != nil {
		t.Fatalf("ListEpisodeCredits: %v", listErr)
	}
	if got := creditedNames(listed.Creators); len(got) != 1 {
		t.Fatalf("credits after the refusal = %v, want the one the episode was baked with", got)
	}
}

// A range edit credits the range to this tenant's people in this tenant's
// roles: an add, or a replace into, another tenant's creator or role is
// refused, and neither the range's credits nor anything of the other tenant's
// changes.
func TestDBBulkEditEpisodeCreditsRefusesAnotherTenantsCreatorOrRole(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	leading := creatorroles.Defaults[0].Name
	fixture := seedSeriesRun(t, env, map[string]string{leading: "Aoi Sakura"}, 2)
	other := env.seedTenantWithAdmin(t, "TENANTB", "tenant-b.example.com", "Tenant B", "TBUSER01", "admin@tenant-b.example.com")
	theirCreator := env.PG.SeedCreator(t, other.Tenant.ID, testutil.CreatorSeed{Name: "Tenant B Creator"})
	theirRole := env.PG.CreatorRoleByName(t, other.Tenant.ID, leading)
	ours := fixture.credit(t, "Aoi Sakura", leading)
	foreign := map[string]*publiraadminv1.EpisodeCreatorCredit{
		"another tenant's creator": {CreatorId: theirCreator.ID.String(), RoleId: ours.RoleId},
		"another tenant's role":    {CreatorId: ours.CreatorId, RoleId: theirRole.ID.String()},
	}

	for name, credit := range foreign {
		for operationName, operation := range map[string]func(*publiraadminv1.BulkEditEpisodeCreditsRequest){
			"add": func(request *publiraadminv1.BulkEditEpisodeCreditsRequest) {
				request.Operation = &publiraadminv1.BulkEditEpisodeCreditsRequest_Add{Add: &publiraadminv1.AddEpisodeCreditOperation{Credit: credit}}
			},
			"replace": func(request *publiraadminv1.BulkEditEpisodeCreditsRequest) {
				request.Operation = &publiraadminv1.BulkEditEpisodeCreditsRequest_Replace{Replace: &publiraadminv1.ReplaceEpisodeCreditOperation{From: ours, To: credit}}
			},
		} {
			t.Run(operationName+" "+name, func(t *testing.T) {
				env.assertLeavesTenantAsItWas(t, other, func() {
					env.assertRefusedAcrossTenants(t, fixture.tenant, connect.CodeInvalidArgument, func() error {
						request := &publiraadminv1.BulkEditEpisodeCreditsRequest{
							Tenant:     fixture.tenant.tenantContext(),
							SeriesId:   fixture.series.ID.String(),
							EpisodeIds: env.episodeIDs(t, fixture.episodes),
						}
						operation(request)
						_, err := env.seriesClient().BulkEditEpisodeCredits(testutil.WithBearer(context.Background(), fixture.tenant.token()), request)
						return err
					})
				})
			})
		}
	}
}

// seedCredits stores count new creators and answers a credit for each, all in
// one role.
func (f bulkCreditFixture) seedCredits(t *testing.T, env *adminDBEnv, count int) []*publiraadminv1.EpisodeCreatorCredit {
	t.Helper()

	rows, err := env.PG.DB.QueryContext(context.Background(), `
		INSERT INTO creators (id, tenant_id, public_id, name)
		SELECT uuidv7(), $1, 'SEEDCR' || lpad(n::text, 6, '0'), 'Seeded ' || n
		FROM generate_series(1, $2::int) AS n
		RETURNING id::text
	`, f.tenant.Tenant.ID, count)
	if err != nil {
		t.Fatalf("seed %d creators: %v", count, err)
	}
	defer rows.Close() //nolint:errcheck
	credits := make([]*publiraadminv1.EpisodeCreatorCredit, 0, count)
	for rows.Next() {
		credit := &publiraadminv1.EpisodeCreatorCredit{RoleId: f.roles[creatorroles.Defaults[0].Name].ID.String()}
		if err := rows.Scan(&credit.CreatorId); err != nil {
			t.Fatalf("scan a seeded creator: %v", err)
		}
		credits = append(credits, credit)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read the seeded creators: %v", err)
	}
	return credits
}

// An episode is held to the same number of credits whether its own list is
// saved or a range add reaches it, and a range add one episode has no room for
// credits none of them.
func TestDBAnEpisodeIsRefusedACreditPastTheBound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := seedSeriesRun(t, env, nil, 2)
	credits := fixture.seedCredits(t, env, maxCreditsPerList+1)
	client := env.seriesClient()
	ctx := testutil.WithBearer(context.Background(), fixture.tenant.token())
	episodeIDs := env.episodeIDs(t, fixture.episodes)
	replace := func(credits []*publiraadminv1.EpisodeCreatorCredit) error {
		_, err := client.ReplaceEpisodeCredits(ctx, &publiraadminv1.ReplaceEpisodeCreditsRequest{
			Tenant:         fixture.tenant.tenantContext(),
			EpisodeId:      episodeIDs[0],
			CreatorCredits: credits,
		})
		return err
	}
	assertRefused := func(call string, err error, want connect.Code) {
		t.Helper()
		if reason := errorInfoReason(t, err); connect.CodeOf(err) != want || reason != rpcerrors.ReasonCreditLimit {
			t.Fatalf("%s past the bound = %v (reason %q), want %v %s", call, err, reason, want, rpcerrors.ReasonCreditLimit)
		}
	}

	assertRefused("ReplaceEpisodeCredits", replace(credits), connect.CodeInvalidArgument)
	if err := replace(credits[:maxCreditsPerList]); err != nil {
		t.Fatalf("ReplaceEpisodeCredits up to the bound: %v", err)
	}

	add := func(credit *publiraadminv1.EpisodeCreatorCredit) error {
		_, err := client.BulkEditEpisodeCredits(ctx, &publiraadminv1.BulkEditEpisodeCreditsRequest{
			Tenant:     fixture.tenant.tenantContext(),
			SeriesId:   fixture.series.ID.String(),
			EpisodeIds: episodeIDs,
			Operation: &publiraadminv1.BulkEditEpisodeCreditsRequest_Add{
				Add: &publiraadminv1.AddEpisodeCreditOperation{Credit: credit},
			},
		})
		return err
	}
	assertRefused("BulkEditEpisodeCredits", add(credits[maxCreditsPerList]), connect.CodeFailedPrecondition)
	if count := env.countRows(t, "SELECT count(*) FROM episode_creators WHERE episode_id = $1", episodeIDs[1]); count != 0 {
		t.Fatalf("credits of the episode with room after the refused add = %d, want 0", count)
	}
	// The full episode already carries this one, so only the other is written.
	if err := add(credits[0]); err != nil {
		t.Fatalf("BulkEditEpisodeCredits a credit the full episode carries: %v", err)
	}
}

func TestDBCreateSeriesRefusesACreditPastTheBound(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	fixture := seedSeriesRun(t, env, nil, 0)
	seeded := fixture.seedCredits(t, env, maxCreditsPerList+1)
	credits := make([]*publiraadminv1.SeriesCreatorCredit, 0, len(seeded))
	for _, credit := range seeded {
		credits = append(credits, &publiraadminv1.SeriesCreatorCredit{CreatorId: credit.CreatorId, RoleId: credit.RoleId})
	}

	_, err := env.seriesClient().CreateSeries(testutil.WithBearer(context.Background(), fixture.tenant.token()), &publiraadminv1.CreateSeriesRequest{
		Tenant:         fixture.tenant.tenantContext(),
		Title:          "Crowded Series",
		CreatorCredits: credits,
	})
	if reason := errorInfoReason(t, err); connect.CodeOf(err) != connect.CodeInvalidArgument || reason != rpcerrors.ReasonCreditLimit {
		t.Fatalf("CreateSeries past the bound = %v (reason %q), want invalid_argument %s", err, reason, rpcerrors.ReasonCreditLimit)
	}
}
