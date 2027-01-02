/**
 * Client-safe barrel: every re-export here must be usable from a Client
 * Component. Do **not** re-export `./health` (or anything else importing a
 * `node:` builtin) — `@publira/ui-components` pulls `cn` from this entry, so a
 * Node-only module here reaches the browser chunking context and breaks the
 * build with "does not support external modules". Import Node-only helpers
 * from their own subpath (`@publira/utils/health`).
 */
export { cn } from "./cn";

export { decodeBase64Url } from "./base64";

export { encodePath } from "./encode-path";

export {
  currentWeekday,
  DEFAULT_TIME_ZONE,
  endOfDayIsoString,
  formatDate,
  formatDateTime,
  formatDateTimeWithWeekday,
  formatPlainDate,
  formatPlainYearMonth,
  formatRelativeTime,
  formatWeekdayName,
  fromDateTimeLocalValue,
  parseInstant,
  plainDateOrNull,
  startOfDayIsoString,
  toDateTimeLocalValue,
  toInstantIsoString,
  WEEKDAY_NUMBERS,
  type CurrentWeekdayOptions,
  type FormatDateTimeOptions,
  type FormatPlainDateOptions,
  type FormatRelativeTimeOptions,
  type FormatWeekdayNameOptions,
  type ToDateTimeLocalOptions,
  type WeekdayNameStyle,
} from "./format-date-time";

export {
  formatBasisPoints,
  formatCount,
  formatPercent,
  currencyDisplayName,
  currencyFractionDigits,
  formatPrice,
  listSupportedCurrencies,
  toMajorUnitDecimal,
  type FormatPercentOptions,
  type FormatPriceOptions,
} from "./format-number";

export {
  formatDuration,
  type DurationStyle,
  type FormatDurationOptions,
} from "./format-duration";

export { MISSING_VALUE } from "./missing-value";

export {
  formatList,
  formatListToParts,
  type FormatListOptions,
  type ListPart,
} from "./format-list";

export {
  DEFAULT_TENANT_THEME_COLORS,
  DEFAULT_TENANT_THEME_FONT_FAMILIES,
  DEFAULT_TENANT_THEME,
  isTenantThemeFontFamily,
  resolveTenantThemeColors,
  resolveTenantThemePalette,
  tenantThemeFontFamilySchema,
  toPubliraThemeCssText,
  toPubliraThemeCssVariables,
  type TenantTheme,
  type TenantThemeColors,
  type TenantThemeFontFamilies,
} from "./theme-css-variables";

export {
  colorContrastRatio,
  findThemeTextContrastIssues,
  THEME_TEXT_CONTRAST_MIN_RATIO,
  THEME_TEXT_CONTRAST_PAIRS,
  type ThemeContrastIssue,
  type ThemeContrastPair,
} from "./theme-contrast";

export { isSameOriginPath } from "./same-origin-path";

export { isValidTimeZone, listSupportedTimeZones } from "./time-zone";
