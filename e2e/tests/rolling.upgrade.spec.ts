import { expect, test } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";

import { signInAsSeedAdmin } from "../src/admin";
import { SEED_TENANT_ID } from "../src/scenarios/auth";
import { SEED_MEMBER } from "../src/scenarios/member-announcements";
import {
  BOUNDARY_READER,
  OTHER_TENANT,
  SEED_TENANT,
} from "../src/scenarios/multi-tenant";
import { VIEWER_EPISODE_PATH } from "../src/scenarios/viewer-pages";
import { signInAsSeedMember } from "../src/storefront";
import {
  storefrontPath,
  WEB_STOREFRONT_BASE_URL,
  WEB_STOREFRONT_OTHER_TENANT_BASE_URL,
} from "../src/urls";
import { viewerPageCanvas } from "../src/viewer";

/**
 * The checks `scripts/smoke-upgrade-compose.sh` makes at every step of a
 * rolling upgrade, on a Compose install of the previous release seeded with
 * that release's own development seed. The web apps it drives may be the
 * previous release's, so a check names only what both releases' screens show.
 *
 * Each step writes a record of its own, the seed member following a series
 * named for the step, and expects every record the database still holds: the
 * ones of the steps the script lists in `PUBLIRA_E2E_UPGRADE_KEPT`, and no
 * other.
 */

/**
 * The series each step's follow names. `db/seeds/dev/010_catalog.sql` dates a
 * series' publication from the day the seed runs, by an offset its ID fixes,
 * and each of these falls before that day, so each is published whenever the
 * seed ran. The member follows none of them in the seed.
 */
const STEP_SERIES = {
  candidate: "SeedSERSAA2A",
  "image-processor": "SeedSERSAA24",
  migrated: "SeedSERSAA1A",
  previous: "SeedSERSAAA9",
  restored: "SeedSERSAA22",
  "rolled-back": "SeedSERSAA15",
  "server-first": "SeedSERSAA19",
  "web-apps-first": "SeedSERSAA14",
} as const;

type Step = keyof typeof STEP_SERIES;

const isStep = (name: string): name is Step => Object.hasOwn(STEP_SERIES, name);

const steps = (names: string): Step[] =>
  names
    .split(",")
    .filter((name) => name.length > 0)
    .map((name) => {
      if (!isStep(name)) {
        throw new Error(`${name} is not a step of the upgrade`);
      }

      return name;
    });

const kept = new Set(steps(process.env.PUBLIRA_E2E_UPGRADE_KEPT ?? ""));

/** The step the script is checking, which only the test that writes needs. */
const currentStep = (): Step => {
  const [step] = steps(process.env.PUBLIRA_E2E_UPGRADE_STEP ?? "");

  if (step === undefined) {
    throw new Error("PUBLIRA_E2E_UPGRADE_STEP names no step of the upgrade");
  }

  return step;
};

/** The seed's purchases of `Seed Episode 001-10`, in `db/seeds/dev/080_purchases.sql`. */
const SEEDED_PURCHASES = 4;

const followTarget = (id: string) => ({
  id,
  type: "FOLLOW_TARGET_TYPE_SERIES",
});

/** What every public API request carries: the tenant it is made to. */
interface TenantRequest {
  tenant: { tenantId: string };
}

interface LoginRequest extends TenantRequest {
  email: string;
  password: string;
}

interface ListRequest extends TenantRequest {
  limit: number;
}

interface FollowRequest extends TenantRequest {
  target: ReturnType<typeof followTarget>;
}

interface FollowAnswer {
  isFollowing?: boolean;
}

interface SeriesDetailRequest extends TenantRequest {
  publicId: string;
}

const call = async <Answer, Body extends TenantRequest>(
  request: APIRequestContext,
  method: string,
  body: Body,
  token?: string
): Promise<{ answer: Answer; status: number }> => {
  const response = await request.post(
    `${WEB_STOREFRONT_BASE_URL}/rpc/publira.v1.${method}`,
    {
      data: body,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }
  );

  // SAFETY: each caller names as `Answer` the JSON the Connect handler for
  // `method` returns.
  return {
    answer: (await response.json()) as Answer,
    status: response.status(),
  };
};

interface LoginAnswer {
  accessToken?: { token: string };
}

const signIn = async (
  request: APIRequestContext,
  tenantId: string,
  credentials: { email: string; password: string }
): Promise<{ status: number; token?: string }> => {
  const { answer, status } = await call<LoginAnswer, LoginRequest>(
    request,
    "AuthService/Login",
    {
      email: credentials.email,
      password: credentials.password,
      tenant: { tenantId },
    }
  );

  return { status, token: answer.accessToken?.token };
};

const seedMemberToken = async (request: APIRequestContext): Promise<string> => {
  const { status, token } = await signIn(request, SEED_TENANT_ID, SEED_MEMBER);
  expect(status).toBe(200);
  expect(token).toBeTruthy();

  return token ?? "";
};

/** A follow names its series by ID, which the series' public ID resolves to. */
const seriesIdOf = async (
  request: APIRequestContext,
  publicId: string
): Promise<string> => {
  const { answer, status } = await call<
    { series?: { id: string } },
    SeriesDetailRequest
  >(request, "CatalogService/GetSeriesDetail", {
    publicId,
    tenant: { tenantId: SEED_TENANT_ID },
  });

  expect(status).toBe(200);
  expect(answer.series?.id).toBeTruthy();

  return answer.series?.id ?? "";
};

test.describe("a rolling upgrade", () => {
  test("the tenant console signs its administrator in", async ({ page }) => {
    await signInAsSeedAdmin(page);

    await expect(page).toHaveURL(/\/series$/u);
    // The cell holds the title alone in the console of a release that does not
    // show the series' ID after it.
    await expect(
      page.getByRole("cell", { name: /^Seed Series \d{3}\b/u }).first()
    ).toBeVisible();
  });

  test("the tenant site signs its reader in", async ({ page }) => {
    await signInAsSeedMember(page);

    await expect(page).toHaveURL(/\/my$/u);
  });

  test("the tenant site shows a series' cover", async ({ page }) => {
    await page.goto(storefrontPath(`/series/${SEED_TENANT.series.publicId}`));

    // `naturalWidth` is what tells a delivered image from one whose request
    // failed: a key the bucket does not hold still lays out an `<img>`.
    const cover = page
      .getByRole("img", { exact: true, name: SEED_TENANT.series.title })
      .first();

    await expect
      .poll(() =>
        cover.evaluate(
          (image: HTMLImageElement) => image.complete && image.naturalWidth > 0
        )
      )
      .toBe(true);
  });

  test("the tenant site shows an episode's pages", async ({ page }) => {
    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));

    await expect(viewerPageCanvas(page, 1)).toHaveAttribute(
      "data-page-status",
      "loaded"
    );
  });

  test("the reader's purchases are still theirs", async ({ request }) => {
    const token = await seedMemberToken(request);

    const { answer, status } = await call<
      { purchases?: { episode?: { publicId: string } }[] },
      ListRequest
    >(
      request,
      "PurchaseService/ListMyPurchases",
      { limit: 50, tenant: { tenantId: SEED_TENANT_ID } },
      token
    );

    expect(status).toBe(200);
    expect(
      (answer.purchases ?? []).filter(
        ({ episode }) => episode?.publicId === SEED_TENANT.series.paidEpisodeId
      )
    ).toHaveLength(SEEDED_PURCHASES);
  });

  test("each tenant keeps its readers and its series to itself", async ({
    page,
    request,
  }) => {
    const memberOnOtherTenant = await signIn(
      request,
      OTHER_TENANT.id,
      SEED_MEMBER
    );

    const readerOnSeedTenant = await signIn(
      request,
      SEED_TENANT_ID,
      BOUNDARY_READER
    );

    const readerOnOwnTenant = await signIn(
      request,
      OTHER_TENANT.id,
      BOUNDARY_READER
    );

    expect(memberOnOtherTenant.token).toBeUndefined();
    expect(readerOnSeedTenant.token).toBeUndefined();
    expect(readerOnOwnTenant.token).toBeTruthy();

    // `*.localhost` resolves to loopback in the browser alone, so the other
    // tenant's site is asked through the page.
    const seedSeriesPath = storefrontPath(
      `/series/${SEED_TENANT.series.publicId}`
    );

    const otherSite = await page.goto(
      `${WEB_STOREFRONT_OTHER_TENANT_BASE_URL}${seedSeriesPath}`
    );

    expect(otherSite?.status()).toBe(404);

    const seedSite = await page.goto(
      storefrontPath(`/series/${OTHER_TENANT.publishedSeries.publicId}`)
    );

    expect(seedSite?.status()).toBe(404);
  });

  test("the reader's follows of every step the database holds are kept", async ({
    request,
  }) => {
    const step = currentStep();
    const token = await seedMemberToken(request);
    const tenant = { tenantId: SEED_TENANT_ID };

    const followed = await call<FollowAnswer, FollowRequest>(
      request,
      "FollowService/Follow",
      {
        target: followTarget(await seriesIdOf(request, STEP_SERIES[step])),
        tenant,
      },
      token
    );

    expect(followed.status).toBe(200);

    const statuses = await Promise.all(
      Object.entries(STEP_SERIES).map(async ([name, publicId]) => {
        const seriesId = await seriesIdOf(request, publicId);

        const { answer, status } = await call<FollowAnswer, FollowRequest>(
          request,
          "FollowService/GetMyFollowStatus",
          { target: followTarget(seriesId), tenant },
          token
        );

        const following = answer.isFollowing ?? false;

        return { following, name, status };
      })
    );

    expect(statuses).toEqual(
      Object.keys(STEP_SERIES).map((name) => {
        const following = name === step || (isStep(name) && kept.has(name));

        return { following, name, status: 200 };
      })
    );
  });
});
