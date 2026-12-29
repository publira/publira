// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TenantMobileAppAssociation } from "#lib/tenant-mobile-app-association";

import { AppLinksForm } from "./app-links-form";

const { save } = vi.hoisted(() => ({
  save: vi.fn<
    (state: ActionForm.State, formData: FormData) => Promise<ActionForm.State>
  >(() => Promise.resolve(null)),
}));

// Its Actions are `"use server"`, so the module cannot be evaluated here.
vi.mock("../_lib/actions", () => ({ updateAppLinksAction: save }));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

const FINGERPRINT_A = Array.from({ length: 32 }, () => "AA").join(":");
const FINGERPRINT_B = Array.from({ length: 32 }, () => "BB").join(":");

const renderForm = (
  props: Partial<Parameters<typeof AppLinksForm>[0]> & {
    association: TenantMobileAppAssociation | undefined;
  }
) => render(<AppLinksForm tenantId="TENANT001" {...props} />);

const platform = (name: string) => within(screen.getByRole("group", { name }));

/** A required field's name carries the label's asterisk after the label text. */
const control = (label: string) =>
  screen.getByRole<HTMLInputElement | HTMLTextAreaElement>("textbox", {
    name: new RegExp(`^${label}\\b`, "u"),
  });

// A control inside a disabled fieldset keeps its own `disabled` property false.
const isDisabled = (element: Element) => element.matches(":disabled");

const submittedControls = () => [
  platform("Android").getByRole("checkbox"),
  control("Application ID"),
  control("SHA-256 signing certificate fingerprints"),
  platform("iOS").getByRole("checkbox"),
  control("Apple Team ID"),
  control("Bundle identifier"),
];

/** A Base UI checkbox is a `<span>`, which says it is closed in ARIA instead. */
const isClosed = (element: Element) =>
  isDisabled(element) || element.getAttribute("aria-disabled") === "true";

const saving = { current: Promise.withResolvers<ActionForm.State>() };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  saving.current.resolve(null);
  saving.current = Promise.withResolvers<ActionForm.State>();
  save.mockClear();
});

describe("AppLinksForm", () => {
  it("opens with both platforms off for a tenant with no app", () => {
    renderForm({ association: {} });

    expect(
      platform("Android")
        .getByRole("checkbox", {
          name: "Links open in the tenant's Android app",
        })
        .getAttribute("aria-checked")
    ).toBe("false");
    expect(isDisabled(control("Application ID"))).toBe(true);
    expect(isDisabled(control("Apple Team ID"))).toBe(true);
  });

  it("opens on the stored identities, one fingerprint per line", () => {
    renderForm({
      association: {
        android: {
          applicationId: "com.example.reader",
          sha256CertFingerprints: [FINGERPRINT_A, FINGERPRINT_B],
        },
        ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
      },
    });

    expect(control("Application ID").value).toBe("com.example.reader");
    expect(control("SHA-256 signing certificate fingerprints").value).toBe(
      `${FINGERPRINT_A}\n${FINGERPRINT_B}`
    );
    expect(control("Apple Team ID").value).toBe("ABCDE12345");
    expect(control("Bundle identifier").value).toBe("com.example.reader");
    expect(isDisabled(control("Bundle identifier"))).toBe(false);
  });

  it("opens a platform's fields when its box is ticked", () => {
    renderForm({ association: {} });

    fireEvent.click(
      platform("iOS").getByRole("checkbox", {
        name: "Links open in the tenant's iOS app",
      })
    );

    expect(isDisabled(control("Apple Team ID"))).toBe(false);
    expect(isDisabled(control("Application ID"))).toBe(true);
  });

  // A disabled field submits nothing, which is how a save clears a platform.
  it.each([
    {
      cleared: "Android",
      submitted: {
        ios_bundle_identifier: "com.example.reader",
        ios_enabled: "on",
        ios_team_id: "ABCDE12345",
      },
    },
    {
      cleared: "iOS",
      submitted: {
        android_application_id: "com.example.reader",
        android_enabled: "on",
        android_fingerprints: FINGERPRINT_A,
      },
    },
  ])(
    "submits no field of $cleared once its box is unticked",
    async ({ cleared, submitted }) => {
      renderForm({
        association: {
          android: {
            applicationId: "com.example.reader",
            sha256CertFingerprints: [FINGERPRINT_A],
          },
          ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
        },
      });

      fireEvent.click(platform(cleared).getByRole("checkbox"));
      fireEvent.click(
        screen.getByRole("button", { name: "Save the app links" })
      );

      await waitFor(() => {
        expect(save).toHaveBeenCalledTimes(1);
      });
      expect(
        Object.fromEntries(
          [...(save.mock.lastCall?.[1] ?? [])].filter(([name]) =>
            /^(?:android|ios)_/u.test(name)
          )
        )
      ).toEqual(submitted);
    }
  );

  it("shows the reason and no field while the stored identities could not be read", () => {
    renderForm({
      association: undefined,
      loadErrorMessage: "Could not load the app links. Please try again later.",
    });

    expect(
      screen.getByText("Could not load the app links. Please try again later.")
    ).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Save the app links",
      }).disabled
    ).toBe(true);
    expect(screen.queryByRole("group", { name: "Android" })).toBeNull();
    expect(screen.queryByRole("group", { name: "iOS" })).toBeNull();
  });

  // The Action carries what the form held when it was submitted, so an edit
  // made while it is in flight would sit under the success message unsaved.
  it("closes every control while the save is in flight", async () => {
    save.mockReturnValueOnce(saving.current.promise);
    renderForm({
      association: {
        android: {
          applicationId: "com.example.reader",
          sha256CertFingerprints: [FINGERPRINT_A],
        },
        ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
      },
    });

    for (const element of submittedControls()) {
      expect(isClosed(element)).toBe(false);
    }

    fireEvent.click(screen.getByRole("button", { name: "Save the app links" }));

    await waitFor(() => {
      for (const element of submittedControls()) {
        expect(isClosed(element)).toBe(true);
      }
    });

    saving.current.resolve(null);
    await waitFor(() => {
      expect(isClosed(control("Apple Team ID"))).toBe(false);
    });
  });

  it("keeps what was typed when the save is refused", async () => {
    save.mockResolvedValueOnce({
      message: "Check the fingerprints.",
      ok: false,
    });
    renderForm({
      association: {
        android: {
          applicationId: "com.example.reader",
          sha256CertFingerprints: [FINGERPRINT_A],
        },
        ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
      },
    });

    const typed = {
      "Apple Team ID": "FGHIJ67890",
      "Application ID": "com.example.other",
      "Bundle identifier": "com.example.another",
      "SHA-256 signing certificate fingerprints": "not a fingerprint",
    };

    for (const [label, value] of Object.entries(typed)) {
      fireEvent.change(control(label), { target: { value } });
    }

    fireEvent.click(screen.getByRole("button", { name: "Save the app links" }));

    expect(await screen.findByText("Check the fingerprints.")).toBeTruthy();

    const submitted = save.mock.lastCall?.[1];
    expect(submitted?.get("android_application_id")).toBe("com.example.other");
    expect(submitted?.get("android_fingerprints")).toBe("not a fingerprint");
    expect(submitted?.get("ios_team_id")).toBe("FGHIJ67890");
    expect(submitted?.get("ios_bundle_identifier")).toBe("com.example.another");

    for (const [label, value] of Object.entries(typed)) {
      expect(control(label).value).toBe(value);
    }
  });
});
