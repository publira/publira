// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CreatorCredits } from "./creator-credits";

vi.mock("#components/locale-context", () => ({
  useLocale: () => "ja",
  useTenantDefaultLocale: () => "en",
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: { children: ReactNode; href: string } & ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
});

describe("CreatorCredits", () => {
  it("names the role once for the creators who share it", () => {
    render(
      <CreatorCredits
        credits={[
          { name: "Jane Doe", publicId: "CREATOR01", roleName: "Story" },
          { name: "John Roe", publicId: "CREATOR02", roleName: "Art" },
          { name: "Mary Poe", publicId: "CREATOR03", roleName: "Art" },
        ]}
        locale="en"
      />
    );

    expect(screen.getAllByText("Art")).toHaveLength(1);
    expect(screen.getByText("John Roe and Mary Poe")).not.toBeNull();
  });

  it("keeps the order the API sent, which is the tenant's role priority", () => {
    const { container } = render(
      <CreatorCredits
        credits={[
          { name: "Jane Doe", publicId: "CREATOR01", roleName: "Supervisor" },
          { name: "John Roe", publicId: "CREATOR02", roleName: "Art" },
        ]}
        locale="en"
      />
    );

    expect(container.textContent).toBe("Supervisor Jane Doe/Art John Roe");
  });

  it("writes a credit that holds no role as the name on its own", () => {
    const { container } = render(
      <CreatorCredits
        credits={[{ name: "Jane Doe", publicId: "CREATOR01", roleName: "" }]}
        locale="en"
      />
    );

    expect(container.textContent).toBe("Jane Doe");
  });

  it("renders nothing for a work that carries no credits", () => {
    const { container } = render(<CreatorCredits credits={[]} locale="en" />);

    expect(container.textContent).toBe("");
  });

  it("links each named creator on their own, still joined as a list", () => {
    const { container } = render(
      <CreatorCredits
        credits={[
          { name: "Jane Doe", publicId: "CREATOR01", roleName: "Story" },
          { name: "John Roe", publicId: "CREATOR02", roleName: "Art" },
          { name: "Mary Poe", publicId: "CREATOR03", roleName: "Art" },
        ]}
        linkedCreatorIds={new Set(["CREATOR01", "CREATOR02", "CREATOR03"])}
        locale="en"
      />
    );

    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")])
    ).toEqual([
      ["Jane Doe", "/ja/creators/CREATOR01"],
      ["John Roe", "/ja/creators/CREATOR02"],
      ["Mary Poe", "/ja/creators/CREATOR03"],
    ]);
    expect(container.textContent).toBe(
      "Story Jane Doe/Art John Roe and Mary Poe"
    );
  });

  it("links two creators of one name to a page each", () => {
    render(
      <CreatorCredits
        credits={[
          { name: "Jane Doe", publicId: "CREATOR01", roleName: "Art" },
          { name: "Jane Doe", publicId: "CREATOR02", roleName: "Art" },
        ]}
        linkedCreatorIds={new Set(["CREATOR01", "CREATOR02"])}
        locale="en"
      />
    );

    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href"))
    ).toEqual(["/ja/creators/CREATOR01", "/ja/creators/CREATOR02"]);
  });

  it("holds no link inside a card, which names no creator to link", () => {
    render(
      <CreatorCredits
        credits={[
          { name: "Jane Doe", publicId: "CREATOR01", roleName: "Story" },
        ]}
        locale="en"
      />
    );

    expect(screen.queryByRole("link")).toBeNull();
  });
});
