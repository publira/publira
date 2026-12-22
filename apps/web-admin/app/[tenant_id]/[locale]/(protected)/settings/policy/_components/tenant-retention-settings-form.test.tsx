// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import type {
  TenantRetentionOverrides,
  TenantRetentionPeriods,
} from "#lib/tenant-retention-settings";

import { TenantRetentionSettingsForm } from "./tenant-retention-settings-form";

/** The answer the mocked Action gives, and the form it was submitted. */
interface PendingSubmission {
  current: PromiseWithResolvers<ActionForm.State>;
  formData?: FormData;
}

const { save } = vi.hoisted(() => {
  const submission: PendingSubmission = {
    current: Promise.withResolvers<ActionForm.State>(),
  };

  return { save: submission };
});

vi.mock("../_lib/actions", () => ({
  updateTenantRetentionSettingsAction: (
    _state: ActionForm.State,
    formData: FormData
  ) => {
    save.formData = formData;

    return save.current.promise;
  },
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

const platformDefaults: TenantRetentionPeriods = {
  contentEventDays: 90,
  dailyRankingSnapshotDays: 90,
  weeklyRankingSnapshotDays: 400,
  withdrawnCommentDays: 180,
};

const EnglishConsole = ({ children }: { children: ReactNode }) => (
  <AdminLocaleTestProvider locale="en">{children}</AdminLocaleTestProvider>
);

const renderForm = async (ui: ReactNode) => {
  await act(() => {
    render(ui, { wrapper: EnglishConsole });
  });
  await screen.findByRole("button", { name: "Save the retention periods" });
};

/** One override group, by the heading its `<legend>` gives it. */
const group = (legend: string) =>
  within(screen.getByRole("group", { name: legend }));

const withdrawnComments = () => group("Withdrawn comments");

const renderPeriods = (overrides: TenantRetentionOverrides) =>
  renderForm(
    <TenantRetentionSettingsForm
      canEdit
      initialSettings={{ overrides, platformDefaults, revision: 4n }}
      tenantId="TENANT001"
    />
  );

const toggleDefault = (legend: string) => {
  fireEvent.click(
    group(legend).getByRole("checkbox", { name: "Use the platform default" })
  );
};

const enterDays = (legend: string, days: string) => {
  fireEvent.change(
    group(legend).getByRole("spinbutton", { name: "Days kept" }),
    { target: { value: days } }
  );
};

const pressSave = () => {
  fireEvent.click(
    screen.getByRole("button", { name: "Save the retention periods" })
  );
};

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
  save.formData = undefined;
});

describe("TenantRetentionSettingsForm", () => {
  it("shows a period with no override as following the platform default", async () => {
    await renderForm(
      <TenantRetentionSettingsForm
        canEdit
        initialSettings={{ platformDefaults, overrides: {}, revision: 0n }}
        tenantId="TENANT001"
      />
    );

    expect(
      withdrawnComments().getByText("Platform default: 180 days")
    ).toBeTruthy();
    expect(
      withdrawnComments()
        .getByRole("checkbox", { name: "Use the platform default" })
        .getAttribute("aria-checked")
    ).toBe("true");
  });

  // A control the tenant is not answering for is disabled, and a disabled
  // control submits nothing — which is how the save says "follow the platform
  // default" rather than writing the figure on screen as the tenant's own.
  it("leaves the entry of a period that follows the default out of the submission", async () => {
    await renderForm(
      <TenantRetentionSettingsForm
        canEdit
        initialSettings={{ platformDefaults, overrides: {}, revision: 0n }}
        tenantId="TENANT001"
      />
    );

    expect(
      withdrawnComments()
        .getByRole<HTMLInputElement>("spinbutton", {
          name: "Days kept",
        })
        .matches(":disabled")
    ).toBe(true);
  });

  it("shows the tenant's own period as its own, and opens it for editing", async () => {
    await renderForm(
      <TenantRetentionSettingsForm
        canEdit
        initialSettings={{
          platformDefaults,
          overrides: { withdrawnCommentDays: 30 },
          revision: 4n,
        }}
        tenantId="TENANT001"
      />
    );

    const days = withdrawnComments().getByRole<HTMLInputElement>("spinbutton", {
      name: "Days kept",
    });

    expect(
      withdrawnComments()
        .getByRole("checkbox", { name: "Use the platform default" })
        .getAttribute("aria-checked")
    ).toBe("false");
    expect(days.matches(":disabled")).toBe(false);
    expect(days.value).toBe("30");
  });

  // A period saved before the lower bound existed still shows as saved, so the
  // tenant sees what has to be raised, and the browser refuses to submit it.
  it("holds a content-event period to its lower bound before submitting", async () => {
    await renderForm(
      <TenantRetentionSettingsForm
        canEdit
        initialSettings={{
          platformDefaults,
          overrides: { contentEventDays: 7 },
          revision: 4n,
        }}
        tenantId="TENANT001"
      />
    );

    const days = group("Content events").getByRole<HTMLInputElement>(
      "spinbutton",
      { name: "Days kept" }
    );

    expect(days.value).toBe("7");
    expect(days.min).toBe("30");
    expect(days.validity.rangeUnderflow).toBe(true);
  });

  it("returns a period to the platform default when the box is ticked again", async () => {
    await renderForm(
      <TenantRetentionSettingsForm
        canEdit
        initialSettings={{
          platformDefaults,
          overrides: { withdrawnCommentDays: 30 },
          revision: 4n,
        }}
        tenantId="TENANT001"
      />
    );

    fireEvent.click(
      withdrawnComments().getByRole("checkbox", {
        name: "Use the platform default",
      })
    );

    expect(
      withdrawnComments()
        .getByRole<HTMLInputElement>("spinbutton", {
          name: "Days kept",
        })
        .matches(":disabled")
    ).toBe(true);
  });

  it("shows the reason and no period while the stored ones could not be read", async () => {
    await renderForm(
      <TenantRetentionSettingsForm
        canEdit
        loadErrorMessage="Could not load the retention periods. Please try again later."
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByText(
        "Could not load the retention periods. Please try again later."
      )
    ).toBeTruthy();
    expect(screen.queryByText(/Platform default/u)).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(
      screen
        .getByRole<HTMLButtonElement>("button", {
          name: "Save the retention periods",
        })
        .matches(":disabled")
    ).toBe(true);
  });

  // A save sends every group, and a group left on the platform default drops
  // the tenant's own period.
  it("opens on the stored periods once a read that failed recovers, so a save does not drop them", async () => {
    const { rerender } = render(
      <TenantRetentionSettingsForm
        canEdit
        loadErrorMessage="Could not load the retention periods. Please try again later."
        tenantId="TENANT001"
      />,
      { wrapper: EnglishConsole }
    );

    // Another card's save renders the screen again, and this read succeeds.
    await act(() => {
      rerender(
        <TenantRetentionSettingsForm
          canEdit
          initialSettings={{
            platformDefaults,
            overrides: { withdrawnCommentDays: 30 },
            revision: 4n,
          }}
          tenantId="TENANT001"
        />
      );
    });

    const days = withdrawnComments().getByRole<HTMLInputElement>("spinbutton", {
      name: "Days kept",
    });

    expect(
      withdrawnComments()
        .getByRole("checkbox", { name: "Use the platform default" })
        .getAttribute("aria-checked")
    ).toBe("false");
    expect(days.matches(":disabled")).toBe(false);
    expect(days.value).toBe("30");
  });

  it("tells an operator without edit rights why the form is read-only", async () => {
    await renderForm(
      <TenantRetentionSettingsForm
        canEdit={false}
        initialSettings={{ platformDefaults, overrides: {}, revision: 0n }}
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByText(
        "Only a tenant administrator can change this setting. You have read-only access."
      )
    ).toBeTruthy();
    expect(
      screen
        .getByRole<HTMLButtonElement>("button", {
          name: "Save the retention periods",
        })
        .matches(":disabled")
    ).toBe(true);
  });

  // The Action carries what the form held when it was submitted, so an edit
  // made while it is in flight would sit under the result unsaved.
  it("closes the periods while the save is in flight", async () => {
    await renderForm(
      <TenantRetentionSettingsForm
        canEdit
        initialSettings={{
          platformDefaults,
          overrides: { withdrawnCommentDays: 30 },
          revision: 4n,
        }}
        tenantId="TENANT001"
      />
    );

    const days = withdrawnComments().getByRole<HTMLInputElement>("spinbutton", {
      name: "Days kept",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Save the retention periods" })
    );

    await waitFor(() => {
      expect(days.matches(":disabled")).toBe(true);
    });

    save.current.resolve({ message: "Could not save.", ok: false });
    expect(await screen.findByText("Could not save.")).toBeTruthy();
    expect(days.matches(":disabled")).toBe(false);
    expect(days.value).toBe("30");
  });

  it("names what a shorter period deletes, and sends nothing until confirmed", async () => {
    await renderPeriods({});

    toggleDefault("Withdrawn comments");
    enterDays("Withdrawn comments", "30");
    toggleDefault("Weekly ranking snapshots");
    enterDays("Weekly ranking snapshots", "500");
    pressSave();

    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("Withdrawn comments")).toBeDefined();
    expect(dialog.queryByText("Content events")).toBeNull();
    expect(dialog.queryByText("Weekly ranking snapshots")).toBeNull();
    expect(save.formData).toBeUndefined();

    fireEvent.click(dialog.getByRole("button", { name: "Save and delete" }));

    await waitFor(() => {
      expect(save.formData?.get("withdrawn_comment_days")).toBe("30");
    });
    expect(save.formData?.get("weekly_ranking_snapshot_days")).toBe("500");
  });

  it("sends nothing when the confirmation is dismissed", async () => {
    await renderPeriods({ withdrawnCommentDays: 60 });

    enterDays("Withdrawn comments", "30");
    pressSave();

    const dialog = within(await screen.findByRole("alertdialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(save.formData).toBeUndefined();
  });

  it("saves a longer period without asking", async () => {
    await renderPeriods({ withdrawnCommentDays: 30 });

    enterDays("Withdrawn comments", "60");
    pressSave();

    await waitFor(() => {
      expect(save.formData?.get("withdrawn_comment_days")).toBe("60");
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks before returning a longer period to the platform default", async () => {
    await renderPeriods({ withdrawnCommentDays: 365 });

    toggleDefault("Withdrawn comments");
    pressSave();

    expect(await screen.findByRole("alertdialog")).toBeDefined();
    expect(save.formData).toBeUndefined();
  });

  // The Action reads an emptied entry as no override.
  it("asks before an emptied entry returns a longer period to the platform default", async () => {
    await renderPeriods({ withdrawnCommentDays: 365 });

    enterDays("Withdrawn comments", "");
    pressSave();

    expect(await screen.findByRole("alertdialog")).toBeDefined();
    expect(save.formData).toBeUndefined();
  });

  it("returns a shorter period to the platform default without asking", async () => {
    await renderPeriods({ withdrawnCommentDays: 30 });

    toggleDefault("Withdrawn comments");
    pressSave();

    await waitFor(() => {
      expect(save.formData).toBeDefined();
    });
    expect(save.formData?.has("withdrawn_comment_days")).toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("reports an entry the browser refuses instead of asking about it", async () => {
    await renderPeriods({ contentEventDays: 60 });

    enterDays("Content events", "7");
    pressSave();

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(save.formData).toBeUndefined();
  });

  it("stops asking once the shorter period is stored", async () => {
    const { rerender } = render(
      <TenantRetentionSettingsForm
        canEdit
        initialSettings={{
          platformDefaults,
          overrides: { withdrawnCommentDays: 60 },
          revision: 4n,
        }}
        tenantId="TENANT001"
      />,
      { wrapper: EnglishConsole }
    );

    enterDays("Withdrawn comments", "30");
    await act(() => {
      rerender(
        <TenantRetentionSettingsForm
          canEdit
          initialSettings={{
            platformDefaults,
            overrides: { withdrawnCommentDays: 30 },
            revision: 5n,
          }}
          tenantId="TENANT001"
        />
      );
    });
    pressSave();

    await waitFor(() => {
      expect(save.formData?.get("withdrawn_comment_days")).toBe("30");
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
