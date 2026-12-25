/** Records created by `db/seeds/scenarios/930_platform_tenant_members.sql`. */

export const PLATFORM_TENANT_MEMBERS_SCENARIO = "930_platform_tenant_members";

/** The Auditor who reads a tenant's members and may change none of them. */
export const PLATFORM_TENANT_MEMBERS_AUDITOR = {
  email: "members-auditor@example.com",
  password: "platformpass",
} as const;
