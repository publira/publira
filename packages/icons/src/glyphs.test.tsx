// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import * as icons from "./index";

/** The name lucide gives the glyph each component wraps. */
const glyphs = {
  ActivityIcon: "activity",
  ArchiveIcon: "archive",
  BellIcon: "bell",
  BoldIcon: "bold",
  BookOpenIcon: "book-open",
  BuildingIcon: "building-2",
  CalendarIcon: "calendar-days",
  ChartIcon: "chart-column",
  CheckIcon: "check",
  ChevronDownIcon: "chevron-down",
  ChevronLeftIcon: "chevron-left",
  ChevronRightIcon: "chevron-right",
  ChevronUpIcon: "chevron-up",
  CloseIcon: "x",
  CodeIcon: "code",
  CoinsIcon: "coins",
  CollectionIcon: "library-big",
  CommentIcon: "message-square",
  CopyIcon: "copy",
  CreditCardIcon: "credit-card",
  DashboardIcon: "layout-dashboard",
  ExternalLinkIcon: "external-link",
  EyeIcon: "eye",
  EyeOffIcon: "eye-off",
  FileTextIcon: "file-text",
  FoldHorizontalIcon: "fold-horizontal",
  GripVerticalIcon: "grip-vertical",
  Heading2Icon: "heading-2",
  Heading3Icon: "heading-3",
  HeartIcon: "heart",
  HelpIcon: "circle-question-mark",
  IdCardIcon: "id-card",
  ImageIcon: "image",
  ItalicIcon: "italic",
  KeyRoundIcon: "key-round",
  LanguageIcon: "languages",
  LinkIcon: "link",
  ListIcon: "list",
  ListOrderedIcon: "list-ordered",
  LockIcon: "lock",
  LogoutIcon: "log-out",
  MailIcon: "mail",
  MaximizeIcon: "maximize",
  MegaphoneIcon: "megaphone",
  MenuIcon: "menu",
  MinimizeIcon: "minimize",
  PaletteIcon: "palette",
  PenLineIcon: "pen-line",
  PlusIcon: "plus",
  ReceiptIcon: "receipt",
  RepeatIcon: "repeat",
  ScaleIcon: "scale",
  ScrollTextIcon: "scroll-text",
  SearchIcon: "search",
  SendIcon: "send",
  SettingsIcon: "settings",
  ShapesIcon: "shapes",
  ShareIcon: "share-2",
  ShieldUserIcon: "shield-user",
  SquareCodeIcon: "square-code",
  StrikethroughIcon: "strikethrough",
  SunMoonIcon: "sun-moon",
  TagIcon: "tag",
  TextQuoteIcon: "text-quote",
  TicketIcon: "ticket",
  TicketPercentIcon: "ticket-percent",
  TrendingUpIcon: "trending-up",
  UnfoldHorizontalIcon: "unfold-horizontal",
  UserIcon: "user-round",
  UsersIcon: "users-round",
  WalletIcon: "wallet",
  WebhookIcon: "webhook",
  WifiOffIcon: "wifi-off",
} satisfies Record<keyof typeof icons, string>;

const glyphByIcon = new Map(Object.entries(glyphs));

describe("every icon component", () => {
  it.each(Object.entries(icons))(
    "%s wraps the glyph listed for it",
    (name, Icon) => {
      const { container } = render(<Icon />);

      expect([...(container.querySelector("svg")?.classList ?? [])]).toContain(
        `lucide-${glyphByIcon.get(name)}`
      );
    }
  );

  it.each(Object.entries(icons))(
    "%s passes its props to the glyph",
    (_name, Icon) => {
      const { container } = render(
        <Icon
          aria-label="Label"
          className="test-icon"
          height={18}
          strokeWidth={3}
          width={20}
        />
      );

      const svg = container.querySelector("svg");

      expect(svg?.classList.contains("test-icon")).toBe(true);
      expect(svg?.getAttribute("aria-label")).toBe("Label");
      expect(svg?.getAttribute("height")).toBe("18");
      expect(svg?.getAttribute("stroke-width")).toBe("3");
      expect(svg?.getAttribute("width")).toBe("20");
    }
  );
});
