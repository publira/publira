import { encodePath } from "@publira/utils";
import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

interface ParseMemberPageSearchParamsInput {
  members_token?: SearchParamValue;
  token?: SearchParamValue;
}

export interface MemberPageSearchParams {
  membersToken: string;
  token: string;
}

const memberPageSearchParamsSchema = z.object({
  members_token: searchParamCursorToken(),
  token: searchParamCursorToken(),
});

export const parseMemberInvitationFilters = (
  input: ParseMemberPageSearchParamsInput
): MemberPageSearchParams => {
  const parsed = memberPageSearchParamsSchema.parse(input);

  return {
    membersToken: parsed.members_token,
    token: parsed.token,
  };
};

export const buildMembersPath = (
  tenantId: string,
  { membersToken, token }: MemberPageSearchParams
): string => {
  const search = new URLSearchParams();

  if (token) {
    search.set("token", token);
  }

  if (membersToken) {
    search.set("members_token", membersToken);
  }

  const query = search.toString();
  const pathname = encodePath("tenants", tenantId, "members");

  return query ? `${pathname}?${query}` : pathname;
};
