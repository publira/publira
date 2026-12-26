import { loginHref } from "#lib/auth-shared";
import { episodePath } from "#lib/episode-path";

export const episodeLoginHref = (
  seriesPublicId: string,
  episodePublicId: string
): string => loginHref(episodePath(seriesPublicId, episodePublicId));
