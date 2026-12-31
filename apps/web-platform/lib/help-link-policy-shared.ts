/** Where the Platform Console's Help links lead, in the order the form offers them. */
export const helpLinkModes = ["official", "custom", "disabled"] as const;

export type HelpLinkMode = (typeof helpLinkModes)[number];

const helpLinkModeSet: ReadonlySet<unknown> = new Set(helpLinkModes);

export const isHelpLinkMode = (value: unknown): value is HelpLinkMode =>
  helpLinkModeSet.has(value);

/** The installation-wide choice of where the Platform Console's Help links lead. */
export interface HelpLinkPolicy {
  /** The documentation base of `custom`, and empty in every other mode. */
  customBaseUrl: string;
  mode: HelpLinkMode;
}

/** What a platform that has saved no policy of its own answers. */
export const OFFICIAL_HELP_LINK_POLICY: HelpLinkPolicy = {
  customBaseUrl: "",
  mode: "official",
};

/** The form fields the Help links choice is posted under. */
export const HELP_LINK_FIELD_NAMES = {
  customBaseUrl: "help_link_custom_base_url",
  mode: "help_link_mode",
} as const;

/**
 * The key of the field error a refused custom base is reported under, which is
 * the key the form schema reads the base into.
 */
export const HELP_LINK_CUSTOM_BASE_URL_ERROR = "helpLinkCustomBaseUrl";
