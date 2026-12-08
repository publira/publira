export const cursorPageHref = (pathname: string, token: string): string => {
  if (!token) {
    return pathname;
  }

  const search = new URLSearchParams({ token });

  return `${pathname}?${search.toString()}`;
};
