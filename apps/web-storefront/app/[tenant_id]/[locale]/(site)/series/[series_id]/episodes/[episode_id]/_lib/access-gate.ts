import { loginHref } from "#lib/auth-shared";

import { episodePath } from "./episode-path";

export const episodeLoginHref = (
  seriesPublicId: string,
  episodePublicId: string
): string => loginHref(episodePath(seriesPublicId, episodePublicId));
