import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";

interface ParseOperatorsSearchParamsInput {
  token?: SearchParamValue;
}

export interface OperatorsSearchParams {
  token: string;
}

const operatorsSearchParamsSchema = z.object({
  token: searchParamCursorToken(),
});

export const parseOperatorsSearchParams = (
  input: ParseOperatorsSearchParamsInput
): OperatorsSearchParams => operatorsSearchParamsSchema.parse(input);

export const buildOperatorsPath = ({ token }: OperatorsSearchParams): string =>
  cursorPageHref("/operators", token);
