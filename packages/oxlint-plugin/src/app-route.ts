/**
 * The segments of a file under a Next.js app's `app/` directory, the directory
 * itself and the file left out, or `null` for a file anywhere else.
 */
export const appRouteSegments = (filename: string): string[] | null => {
  const route = /\/apps\/[^/]+\/app\/(?<route>.*)$/u.exec(
    filename.replaceAll("\\", "/")
  )?.groups?.route;

  return route === undefined ? null : route.split("/").slice(0, -1);
};
