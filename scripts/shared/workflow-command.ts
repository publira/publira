/**
 * The workflow commands a script prints to annotate a run, with what GitHub
 * requires escaped in their values. `scripts/vulns/scan-report.ts` reads them back.
 */

/** What an annotation says, and the file it says it about. */
export interface Annotation {
  readonly file?: string;
  readonly line?: number;
  readonly message: string;
}

export type AnnotationLevel = "error" | "warning";

// `%` goes first, or it would escape the escapes the others leave.
const escapeMessage = (value: string): string =>
  value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

const escapeProperty = (value: string): string =>
  escapeMessage(value).replaceAll(":", "%3A").replaceAll(",", "%2C");

/** The `::error` or `::warning` line that annotates a run with `annotation`. */
export const annotationCommand = (
  level: AnnotationLevel,
  { file, line, message }: Annotation
): string => {
  const properties = [
    ...(file === undefined ? [] : [`file=${escapeProperty(file)}`]),
    ...(line === undefined ? [] : [`line=${line}`]),
  ].join(",");

  const separator = properties === "" ? "" : " ";

  return `::${level}${separator}${properties}::${escapeMessage(message)}`;
};
