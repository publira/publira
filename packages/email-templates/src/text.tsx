import type { CSSProperties, JSX, ReactNode } from "react";
import { Link, Text } from "react-email";

import { emailColors, emailFonts } from "./colors";

const headingStyle: CSSProperties = {
  color: emailColors.foreground,
  fontFamily: emailFonts.serif,
  fontSize: "22px",
  fontWeight: 600,
  lineHeight: "30px",
  margin: "0 0 8px",
};

const introStyle: CSSProperties = {
  color: emailColors.muted,
  fontSize: "13px",
  lineHeight: "20px",
  margin: "0 0 16px",
};

const bodyStyle: CSSProperties = {
  color: emailColors.foreground,
  fontSize: "15px",
  lineHeight: "24px",
  margin: "0 0 24px",
};

const detailStyle: CSSProperties = {
  color: emailColors.foreground,
  fontSize: "14px",
  lineHeight: "22px",
  margin: "8px 0 0",
  wordBreak: "break-all",
};

const detailListStyle: CSSProperties = {
  color: emailColors.foreground,
  fontSize: "14px",
  lineHeight: "22px",
  listStyleType: "none",
  margin: "4px 0 0",
  padding: "0 0 0 16px",
  wordBreak: "break-word",
};

const metaStyle: CSSProperties = {
  color: emailColors.muted,
  fontSize: "13px",
  lineHeight: "20px",
  margin: "24px 0 0",
};

const letterStyle: CSSProperties = {
  color: emailColors.foreground,
  fontSize: "15px",
  lineHeight: "24px",
  margin: "0 0 24px",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
};

const quoteStyle: CSSProperties = {
  backgroundColor: emailColors.background,
  borderLeft: `3px solid ${emailColors.border}`,
  color: emailColors.foreground,
  fontSize: "15px",
  lineHeight: "24px",
  margin: "8px 0 24px",
  padding: "12px 16px",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
};

const fallbackStyle: CSSProperties = {
  color: emailColors.muted,
  fontSize: "12px",
  lineHeight: "20px",
  margin: "16px 0 0",
  wordBreak: "break-all",
};

const fallbackLinkStyle: CSSProperties = {
  color: emailColors.brand,
};

export interface EmailTextProps {
  children: ReactNode;
}

/** The card's title, one per template. */
export const EmailHeading = ({ children }: EmailTextProps): JSX.Element => (
  <Text style={headingStyle}>{children}</Text>
);

/** The line under the heading that says why the mail arrived. */
export const EmailIntro = ({ children }: EmailTextProps): JSX.Element => (
  <Text style={introStyle}>{children}</Text>
);

/** What the recipient is asked to do, above the button. */
export const EmailBody = ({ children }: EmailTextProps): JSX.Element => (
  <Text style={bodyStyle}>{children}</Text>
);

/** One labelled value, such as an email address the mail talks about. */
export const EmailDetail = ({ children }: EmailTextProps): JSX.Element => (
  <Text style={detailStyle}>{children}</Text>
);

/** The things an `EmailDetail` above it counts, one `<li>` each. */
export const EmailDetailList = ({ children }: EmailTextProps): JSX.Element => (
  <ul style={detailListStyle}>{children}</ul>
);

/** A closing remark: an expiry, or what to do about an unexpected mail. */
export const EmailMeta = ({ children }: EmailTextProps): JSX.Element => (
  <Text style={metaStyle}>{children}</Text>
);

/**
 * What a person wrote to the recipient, which is the whole point of the mail:
 * an answer from a member of staff. It keeps the line breaks they typed, like
 * `EmailQuote`, but reads as the mail's own text rather than as a quotation.
 */
export const EmailLetter = ({ children }: EmailTextProps): JSX.Element => (
  <Text style={letterStyle}>{children}</Text>
);

/**
 * Text somebody other than the sender wrote, shown as they typed it. The line
 * breaks are theirs, so the block preserves them rather than reflowing the
 * paragraphs into one.
 */
export const EmailQuote = ({ children }: EmailTextProps): JSX.Element => (
  <Text style={quoteStyle}>{children}</Text>
);

export interface EmailFallbackLinkProps {
  children: ReactNode;
  href: string;
}

/**
 * The URL spelled out for a client that strips the button. `children` is the
 * sentence introducing it; the link text is the URL itself, so a recipient who
 * cannot click it can still read where the link goes.
 */
export const EmailFallbackLink = ({
  children,
  href,
}: EmailFallbackLinkProps): JSX.Element => (
  <Text style={fallbackStyle}>
    {children}{" "}
    <Link href={href} style={fallbackLinkStyle}>
      {href}
    </Link>
  </Text>
);
