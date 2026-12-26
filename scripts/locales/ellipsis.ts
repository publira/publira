const fullStops = /\.{3,}/gu;

/**
 * The places [message] writes an ellipsis as full stops. The catalogs write the
 * one character `…`, so that the same copy reads the same on every screen.
 */
export const fullStopEllipses = (message: string): string[] =>
  [...message.matchAll(fullStops)].map((match) => {
    const start = Math.max(0, match.index - 8);
    const end = Math.min(message.length, match.index + match[0].length + 4);

    return message.slice(start, end);
  });
