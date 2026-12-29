// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import * as Toast from "@publira/ui-components/toast";
import {
  act,
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import type {
  PaymentProvider,
  TenantPaymentProviderSettings,
  TenantPaymentProviders,
} from "#lib/payment-settings-shared";

import type { TenantPaymentSettingsFormState } from "../payment-types";
import { TenantPaymentProviderList } from "./tenant-payment-provider-list";

type SaveAction = (
  state: TenantPaymentSettingsFormState,
  formData: FormData
) => Promise<TenantPaymentSettingsFormState>;

type RemoveAction = (
  state: ActionForm.State,
  formData: FormData
) => Promise<ActionForm.State>;

const { actions } = vi.hoisted(() => ({
  actions: {
    add: vi.fn<SaveAction>(),
    remove: vi.fn<RemoveAction>(),
    save: vi.fn<SaveAction>(),
  },
}));

vi.mock("../_lib/actions", () => ({
  addTenantPaymentProviderAction: (
    state: TenantPaymentSettingsFormState,
    formData: FormData
  ) => actions.add(state, formData),
  removeTenantPaymentProviderAction: (
    state: ActionForm.State,
    formData: FormData
  ) => actions.remove(state, formData),
  saveTenantPaymentProviderAction: (
    state: TenantPaymentSettingsFormState,
    formData: FormData
  ) => actions.save(state, formData),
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

const stripe: PaymentProvider = {
  currencies: ["JPY", "USD"],
  displayName: "Stripe",
  fields: [
    { name: "secret_key", public: false, required: true, secret: true },
    { name: "webhook_secret", public: false, required: true, secret: true },
  ],
  id: "stripe",
  subscriptions: true,
  webhookPath: "/api/v1/webhook/payment/stripe",
};

const payjp: PaymentProvider = {
  currencies: ["JPY"],
  displayName: "PAY.JP",
  fields: [
    { name: "secret_key", public: false, required: true, secret: true },
    { name: "webhook_token", public: false, required: true, secret: true },
  ],
  id: "payjp",
  subscriptions: false,
  webhookPath: "/api/v1/webhook/payment/payjp",
};

// A second provider that takes recurring payments, which only the first ready
// one of sells the plans.
const examplePay: PaymentProvider = {
  currencies: ["JPY", "USD"],
  displayName: "Example Pay",
  fields: [{ name: "secret_key", public: false, required: true, secret: true }],
  id: "examplepay",
  subscriptions: true,
  webhookPath: "/api/v1/webhook/payment/examplepay",
};

// A provider no catalog has copy for, so its fields are named as declared.
const unnamedPay: PaymentProvider = {
  currencies: ["JPY", "USD"],
  displayName: "Unnamed Pay",
  fields: [
    { name: "secret_key", public: false, required: true, secret: true },
    { name: "public_key", public: true, required: true, secret: false },
    { name: "webhook_token", public: false, required: false, secret: true },
  ],
  id: "unnamedpay",
  subscriptions: false,
  webhookPath: "/api/v1/webhook/payment/unnamedpay",
};

const paypay: PaymentProvider = {
  currencies: ["JPY"],
  displayName: "PayPay",
  fields: [
    { name: "api_key", public: false, required: true, secret: true },
    { name: "api_secret", public: false, required: true, secret: true },
    { name: "merchant_id", public: false, required: true, secret: false },
    { name: "environment", public: false, required: false, secret: false },
  ],
  id: "paypay",
  subscriptions: false,
  webhookPath: "/api/v1/webhook/payment/paypay",
};

const paidy: PaymentProvider = {
  currencies: ["JPY"],
  displayName: "Paidy",
  fields: [
    { name: "public_key", public: true, required: true, secret: false },
    { name: "secret_key", public: false, required: true, secret: true },
  ],
  id: "paidy",
  subscriptions: false,
  webhookPath: "/api/v1/webhook/payment/paidy",
};

const registered = [payjp, stripe];

const readyStripe: TenantPaymentProviderSettings = {
  enabled: true,
  fields: [
    { configured: true, hint: "sk_test_••••••••KLMN", name: "secret_key" },
    { configured: true, hint: "whsec_••••••••WXYZ", name: "webhook_secret" },
  ],
  provider: "stripe",
  ready: true,
  retired: false,
};

const disabledPayjp: TenantPaymentProviderSettings = {
  enabled: false,
  fields: [
    { configured: true, hint: "sk_test_••••••••ABCD", name: "secret_key" },
    { configured: true, hint: "whook_••••••••EFGH", name: "webhook_token" },
  ],
  provider: "payjp",
  ready: false,
  retired: false,
};

const holding = (
  providers: TenantPaymentProviderSettings[],
  overrides: Partial<TenantPaymentProviders> = {}
): TenantPaymentProviders => ({
  currency: "JPY",
  currencyLocked: false,
  providers,
  ...overrides,
});

const render = (ui: ReactNode) =>
  renderBase(ui, {
    wrapper: ({ children }) => (
      <AdminLocaleTestProvider locale="en">
        <Toast.Provider>
          {children}
          <Toast.Stack aria-label="Action results">
            <Toast.Close aria-label="Close" />
          </Toast.Stack>
        </Toast.Provider>
      </AdminLocaleTestProvider>
    ),
  });

/** A provider the tenant holds switched off, with nothing stored for it. */
const unset = (provider: PaymentProvider): TenantPaymentProviderSettings => ({
  enabled: false,
  fields: provider.fields.map((field) => ({
    configured: false,
    hint: "",
    name: field.name,
  })),
  provider: provider.id,
  ready: false,
  retired: false,
});

/**
 * Whether a control refuses input, whichever way it says so. A native control
 * its `<fieldset>` closes keeps `disabled` false and matches `:disabled`, and
 * the payments checkbox is a Base UI one that says so with `aria-disabled`.
 */
const isClosed = (element: HTMLElement) =>
  element.matches(":disabled") ||
  element.getAttribute("aria-disabled") === "true";

/** The card of the provider the tenant holds under `name`. */
const card = (name: string) => screen.getByRole("region", { name });

const stripeAlone = (settings: TenantPaymentProviderSettings) => (
  <TenantPaymentProviderList
    held={holding([settings])}
    locale="en"
    providers={[stripe]}
    tenantId="TENANT001"
  />
);

const submittedControls = () => [
  screen.getByRole("checkbox", { name: "Enable payments" }),
  screen.getByRole("button", { name: "Change" }),
  screen.getByLabelText(/Webhook signing secret/u),
];

const addForm = () => screen.getByRole("region", { name: "Add a provider" });

const save = {
  current: Promise.withResolvers<TenantPaymentSettingsFormState>(),
};

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<TenantPaymentSettingsFormState>();
  vi.unstubAllGlobals();
  actions.add.mockReset();
  actions.remove.mockReset();
  actions.save.mockReset();
});

describe("TenantPaymentProviderList", () => {
  it("says no provider is set and offers every registered one to add", async () => {
    actions.add.mockResolvedValue({ message: "PAY.JP was added.", ok: true });

    render(
      <TenantPaymentProviderList
        held={holding([])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
        webhookOrigin="https://comics.example"
      />
    );

    expect(screen.getByText("Not set")).toBeDefined();
    expect(
      screen.getByText(
        "No payment provider has been added yet, so readers cannot buy paid episodes."
      )
    ).toBeDefined();

    const form = addForm();
    expect(
      within(form).getByRole("combobox", { name: "Payment provider" })
        .textContent
    ).toContain("PAY.JP");
    expect(
      within(form).getByText(
        "https://comics.example/api/v1/webhook/payment/payjp"
      )
    ).toBeDefined();

    fireEvent.click(
      within(form).getByRole("checkbox", { name: "Enable payments" })
    );
    fireEvent.change(within(form).getByLabelText(/^Secret key/u), {
      target: { value: "sk_test_new" },
    });
    fireEvent.change(within(form).getByLabelText(/^Webhook token/u), {
      target: { value: "whook_new" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Add provider" }));

    await waitFor(() => {
      expect(actions.add).toHaveBeenCalled();
    });
    const formData = actions.add.mock.calls[0]?.[1];
    expect(formData?.get("tenant_id")).toBe("TENANT001");
    expect(formData?.get("provider")).toBe("payjp");
    expect(formData?.get("enabled")).toBe("on");
    expect(formData?.get("credential_secret_key")).toBe("sk_test_new");
    expect(formData?.get("credential_webhook_token")).toBe("whook_new");
    expect(await screen.findByText("PAY.JP was added.")).toBeDefined();
  });

  it("shows a card per provider the tenant holds, and adds only the others", () => {
    render(
      <TenantPaymentProviderList
        held={holding([readyStripe])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
        webhookOrigin="https://comics.example"
      />
    );

    const stripeCard = card("Stripe");
    expect(within(stripeCard).getByText("Ready")).toBeDefined();
    expect(
      within(stripeCard).getByText("Readers can pay through Stripe.")
    ).toBeDefined();
    expect(
      within(stripeCard).getByDisplayValue("sk_test_••••••••KLMN")
    ).toBeDefined();
    expect(
      within(stripeCard).getByText(
        "https://comics.example/api/v1/webhook/payment/stripe"
      )
    ).toBeDefined();

    const form = addForm();
    expect(
      within(form).getByRole("combobox", { name: "Payment provider" })
        .textContent
    ).toContain("PAY.JP");
    expect(within(form).queryByDisplayValue("sk_test_••••••••KLMN")).toBeNull();
  });

  it("copies each provider's webhook URL", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(
      <TenantPaymentProviderList
        held={holding([readyStripe])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
        webhookOrigin="https://comics.example"
      />
    );

    const copy = within(card("Stripe")).getByRole("button", {
      name: "Copy the webhook URL",
    });

    expect(copy.matches(":disabled")).toBe(false);
    await act(() => {
      fireEvent.click(copy);
    });
    expect(writeText).toHaveBeenLastCalledWith(
      "https://comics.example/api/v1/webhook/payment/stripe"
    );
  });

  it("offers no addition once the tenant holds every provider", () => {
    render(
      <TenantPaymentProviderList
        held={holding([readyStripe, disabledPayjp])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    expect(within(card("PAY.JP")).getByText("Disabled")).toBeDefined();
    expect(screen.queryByRole("region", { name: "Add a provider" })).toBeNull();
  });

  it("names what each provider sells, plans only through the one that takes recurring payments", () => {
    render(
      <TenantPaymentProviderList
        held={holding([readyStripe, disabledPayjp])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    expect(
      within(card("Stripe")).getByText(
        "Sells episodes, volumes, subscription plans, coins, and tips."
      )
    ).toBeDefined();
    expect(
      within(card("PAY.JP")).getByText(
        "Sells episodes, volumes, coins, and tips. It takes no recurring payments, so it sells no subscription plans."
      )
    ).toBeDefined();
  });

  it("names the provider the plans go through on a second one that takes recurring payments", () => {
    render(
      <TenantPaymentProviderList
        held={holding([
          readyStripe,
          {
            enabled: true,
            fields: [
              { configured: true, hint: "ex_••••1234", name: "secret_key" },
            ],
            provider: "examplepay",
            ready: true,
            retired: false,
          },
        ])}
        locale="en"
        providers={[...registered, examplePay]}
        tenantId="TENANT001"
      />
    );

    expect(
      within(card("Example Pay")).getByText(
        "Sells episodes, volumes, coins, and tips. Subscription plans are sold through Stripe, the first ready provider that takes recurring payments."
      )
    ).toBeDefined();
  });

  it("offers only the currencies every provider the tenant sells through charges in", () => {
    render(
      <TenantPaymentProviderList
        held={holding([readyStripe, disabledPayjp])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    fireEvent.click(
      within(card("Stripe")).getByRole("combobox", { name: "Currency" })
    );
    expect(
      screen.getAllByRole("option").map((option) => option.textContent)
    ).toEqual(["Japanese Yen (JPY)"]);
  });

  it("says why a provider cannot sell beside the others in the tenant's currency", () => {
    render(
      <TenantPaymentProviderList
        held={holding([readyStripe], { currency: "USD", currencyLocked: true })}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    expect(
      within(addForm()).getByText(
        "PAY.JP does not charge in USD, which this tenant sells in, so it cannot sell beside the others."
      )
    ).toBeDefined();
  });

  it("saves a card's provider alone", async () => {
    actions.save.mockResolvedValue({
      message: "The Stripe settings were saved.",
      ok: true,
    });

    render(
      <TenantPaymentProviderList
        held={holding([readyStripe, disabledPayjp])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    fireEvent.click(
      within(card("Stripe")).getByRole("button", { name: "Save" })
    );

    await waitFor(() => {
      expect(actions.save).toHaveBeenCalled();
    });
    const formData = actions.save.mock.calls[0]?.[1];
    expect(formData?.get("provider")).toBe("stripe");
    expect(formData?.get("credential_secret_key_mode")).toBe("keep");
    expect(formData?.get("credential_webhook_token_mode")).toBeNull();
    // The card answers a save in a toast, the way it answers a removal, and
    // leaves no message under the form.
    expect(
      await screen.findByText("The Stripe settings were saved.")
    ).toBeDefined();
    expect(
      within(card("Stripe")).queryByText("The Stripe settings were saved.")
    ).toBeNull();
  });

  it("removes a provider once it is confirmed, posting none of its credentials", async () => {
    actions.remove.mockResolvedValue({
      message:
        "PAY.JP was removed. Its credentials are kept for what it already took.",
      ok: true,
    });

    render(
      <TenantPaymentProviderList
        held={holding([readyStripe, disabledPayjp])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    fireEvent.click(
      within(card("PAY.JP")).getByRole("button", { name: "Remove" })
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Remove PAY.JP?")).toBeDefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(actions.remove).toHaveBeenCalled();
    });
    const formData = actions.remove.mock.calls[0]?.[1];
    expect(formData?.get("tenant_id")).toBe("TENANT001");
    expect(formData?.get("provider")).toBe("payjp");
    expect(formData?.get("retired")).toBeNull();
    expect(formData?.get("credential_secret_key_mode")).toBeNull();
    expect(
      await screen.findByText(
        "PAY.JP was removed. Its credentials are kept for what it already took."
      )
    ).toBeDefined();
  });

  it("shows a removed provider as removed, and offers to add it back or delete it", async () => {
    actions.remove.mockResolvedValue({
      message: "PAY.JP and its credentials were deleted.",
      ok: true,
    });

    render(
      <TenantPaymentProviderList
        held={holding([readyStripe, { ...disabledPayjp, retired: true }])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    const payjpCard = card("PAY.JP");
    expect(within(payjpCard).getByText("Removed")).toBeDefined();
    expect(within(payjpCard).queryByText(/^Sells /u)).toBeNull();
    expect(
      within(payjpCard).getByRole("button", { name: "Add back" })
    ).toBeDefined();

    fireEvent.click(within(payjpCard).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(actions.remove).toHaveBeenCalled();
    });
    expect(actions.remove.mock.calls[0]?.[1].get("retired")).toBe("1");
  });

  it("adds a removed provider back by saving it with the credentials it kept", async () => {
    actions.save.mockResolvedValue({
      message: "The PAY.JP settings were saved.",
      ok: true,
    });

    render(
      <TenantPaymentProviderList
        held={holding([readyStripe, { ...disabledPayjp, retired: true }])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    fireEvent.click(
      within(card("PAY.JP")).getByRole("button", { name: "Add back" })
    );

    await waitFor(() => {
      expect(actions.save).toHaveBeenCalledTimes(1);
    });
    const formData = actions.save.mock.calls[0]?.[1];
    expect(formData?.get("tenant_id")).toBe("TENANT001");
    expect(formData?.get("provider")).toBe("payjp");
    expect(formData?.get("credential_secret_key_mode")).toBe("keep");
    expect(formData?.get("credential_webhook_token_mode")).toBe("keep");
    expect(formData?.get("retired")).toBeNull();
    expect(actions.remove).not.toHaveBeenCalled();
  });

  it("lists a provider this build no longer registers, by its ID, and removes it", async () => {
    actions.remove.mockResolvedValue({
      message:
        "examplepay was removed. Its credentials are kept for what it already took.",
      ok: true,
    });

    render(
      <TenantPaymentProviderList
        held={holding([
          {
            enabled: true,
            fields: [],
            provider: "examplepay",
            ready: false,
            retired: false,
          },
        ])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    expect(screen.queryByText("Not set")).toBeNull();
    const examplePayCard = card("examplepay");
    expect(within(examplePayCard).getByText("Unavailable")).toBeDefined();
    expect(
      within(examplePayCard).getByText(
        "examplepay is no longer available on this server, so nothing is sold through it. Its credentials stay stored until it is deleted."
      )
    ).toBeDefined();
    expect(within(examplePayCard).queryByRole("textbox")).toBeNull();
    expect(
      within(examplePayCard).queryByRole("button", { name: "Save" })
    ).toBeNull();
    expect(
      within(addForm()).getByRole("combobox", { name: "Payment provider" })
        .textContent
    ).toContain("PAY.JP");

    fireEvent.click(
      within(examplePayCard).getByRole("button", { name: "Remove" })
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Remove examplepay?")).toBeDefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(actions.remove).toHaveBeenCalled();
    });
    const formData = actions.remove.mock.calls[0]?.[1];
    expect(formData?.get("tenant_id")).toBe("TENANT001");
    expect(formData?.get("provider")).toBe("examplepay");
    expect(formData?.get("retired")).toBeNull();
    expect(
      await screen.findByText(
        "examplepay was removed. Its credentials are kept for what it already took."
      )
    ).toBeDefined();
  });

  it("offers to delete a removed provider this build no longer registers", async () => {
    actions.remove.mockResolvedValue({
      message: "examplepay and its credentials were deleted.",
      ok: true,
    });

    render(
      <TenantPaymentProviderList
        held={holding([
          readyStripe,
          {
            enabled: false,
            fields: [],
            provider: "examplepay",
            ready: false,
            retired: true,
          },
        ])}
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    const examplePayCard = card("examplepay");
    expect(within(examplePayCard).getByText("Removed")).toBeDefined();
    expect(
      within(examplePayCard).queryByRole("button", { name: "Add back" })
    ).toBeNull();

    fireEvent.click(
      within(examplePayCard).getByRole("button", { name: "Delete" })
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(actions.remove).toHaveBeenCalled();
    });
    const formData = actions.remove.mock.calls[0]?.[1];
    expect(formData?.get("provider")).toBe("examplepay");
    expect(formData?.get("retired")).toBe("1");
  });

  it("names PAY.JP's fields and tells where each comes from and where the webhook goes", () => {
    render(
      <TenantPaymentProviderList
        held={holding([unset(payjp)])}
        locale="en"
        providers={[payjp]}
        tenantId="TENANT001"
        webhookOrigin="https://comics.example"
      />
    );

    expect(screen.getByLabelText("Secret key")).toBeDefined();
    expect(screen.getByLabelText("Webhook token")).toBeDefined();
    expect(
      screen.getByText(
        "The secret key (sk_live_… or sk_test_…) on the API settings page of the PAY.JP dashboard. A test key takes test payments only."
      )
    ).toBeDefined();
    expect(
      screen.getByText(
        "The webhook token (whook_…) shown in the account settings of the PAY.JP dashboard."
      )
    ).toBeDefined();
    expect(
      screen.getByText("https://comics.example/api/v1/webhook/payment/payjp")
    ).toBeDefined();
    expect(
      screen.getByText(
        "PAY.JP sends every notification with the webhook token stored above, and one that does not carry it is refused."
      )
    ).toBeDefined();
  });

  it("names PayPay's fields and tells where each comes from and how its notifications are checked", () => {
    render(
      <TenantPaymentProviderList
        held={holding([unset(paypay)])}
        locale="en"
        providers={[paypay]}
        tenantId="TENANT001"
        webhookOrigin="https://comics.example"
      />
    );

    expect(screen.getByLabelText("API key")).toBeDefined();
    expect(screen.getByLabelText("API secret")).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>("Merchant ID").type).toBe(
      "text"
    );
    expect(
      screen.getByText(
        "The merchant ID shown beside the API key in PayPay for Developers, which every request to PayPay names."
      )
    ).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>("Environment").type).toBe(
      "text"
    );
    expect(
      screen.getByText(
        "Leave it empty for a production key, or enter sandbox for a key of PayPay's sandbox."
      )
    ).toBeDefined();
    expect(
      screen.getByText("https://comics.example/api/v1/webhook/payment/paypay")
    ).toBeDefined();
    expect(
      screen.getByText(
        "PayPay signs no notification, so each one is checked by reading its payment back from PayPay's API with the key above."
      )
    ).toBeDefined();
  });

  it("names Paidy's fields and tells where each comes from and where test notifications go", () => {
    render(
      <TenantPaymentProviderList
        held={holding([
          {
            ...unset(paidy),
            fields: [
              { configured: true, hint: "pk_test_4242", name: "public_key" },
              { configured: false, hint: "", name: "secret_key" },
            ],
          },
        ])}
        locale="en"
        providers={[paidy]}
        tenantId="TENANT001"
        webhookOrigin="https://comics.example"
      />
    );

    const publicKey = screen.getByLabelText<HTMLInputElement>("Public key");
    expect(publicKey.type).toBe("text");
    expect(publicKey.value).toBe("pk_test_4242");
    expect(screen.getByLabelText<HTMLInputElement>("Secret key").type).toBe(
      "password"
    );
    expect(
      screen.getByText(
        "The public key (pk_…) in the Paidy merchant dashboard, which the payment page opens Paidy Checkout with."
      )
    ).toBeDefined();
    expect(
      screen.getByText(
        "The secret key (sk_…) of the same mode as the public key, from the Paidy merchant dashboard. Test keys take test payments only."
      )
    ).toBeDefined();
    expect(
      screen.getByText("https://comics.example/api/v1/webhook/payment/paidy")
    ).toBeDefined();
    expect(
      screen.getByText(
        "Paidy signs no notification, so each one is checked by reading its payment back from Paidy's API with the secret key above. For test keys, register this URL as the test webhook URL, which is the only place Paidy sends the notifications of test payments."
      )
    ).toBeDefined();
  });

  it("names the fields of a provider without copy as it declares them", () => {
    render(
      <TenantPaymentProviderList
        held={holding([unset(unnamedPay)])}
        locale="en"
        providers={[unnamedPay]}
        tenantId="TENANT001"
        webhookOrigin="https://comics.example"
      />
    );

    expect(screen.getByLabelText<HTMLInputElement>("public_key").type).toBe(
      "text"
    );
    expect(screen.getByLabelText<HTMLInputElement>("webhook_token").type).toBe(
      "password"
    );
    expect(
      screen.getByText(
        "Register this URL with Unnamed Pay as where it sends payment notifications."
      )
    ).toBeDefined();
  });

  it("posts each credential with what the card did to it", async () => {
    actions.save.mockResolvedValue(null);

    render(
      <TenantPaymentProviderList
        held={holding([
          {
            enabled: true,
            fields: [
              {
                configured: true,
                hint: "sk_test_••••••••KLMN",
                name: "secret_key",
              },
              { configured: true, hint: "pk_test_4242", name: "public_key" },
              {
                configured: true,
                hint: "whtok_••••••••WXYZ",
                name: "webhook_token",
              },
            ],
            provider: "unnamedpay",
            ready: true,
            retired: false,
          },
        ])}
        locale="en"
        providers={[unnamedPay]}
        tenantId="TENANT001"
      />
    );

    // The card's own removal of the provider comes first, and only the
    // credential the provider does not require has one beside it.
    const removals = screen.getAllByRole("button", { name: "Remove" });
    expect(removals).toHaveLength(2);
    fireEvent.click(removals[1]);
    expect(screen.getByText("Removed when you save.")).toBeDefined();
    fireEvent.change(screen.getByLabelText("public_key"), {
      target: { value: "pk_test_9999" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(actions.save).toHaveBeenCalled();
    });
    const formData = actions.save.mock.calls[0]?.[1];
    expect(formData?.get("provider")).toBe("unnamedpay");
    expect(formData?.get("credential_secret_key_mode")).toBe("keep");
    expect(formData?.get("credential_public_key_mode")).toBe("replace");
    expect(formData?.get("credential_public_key")).toBe("pk_test_9999");
    expect(formData?.get("credential_webhook_token_mode")).toBe("clear");
  });

  it("keeps the currency once the tenant has a purchase", () => {
    render(
      <TenantPaymentProviderList
        held={holding([readyStripe], { currencyLocked: true })}
        locale="en"
        providers={[stripe]}
        tenantId="TENANT001"
      />
    );

    expect(isClosed(screen.getByRole("combobox", { name: "Currency" }))).toBe(
      true
    );
    expect(
      screen.getByText(
        /The currency cannot change now that this tenant has a purchase/u
      )
    ).toBeDefined();
  });

  it("says a provider that is on without its credentials is incomplete", () => {
    render(
      <TenantPaymentProviderList
        held={holding([{ ...unset(stripe), enabled: true }])}
        locale="en"
        providers={[stripe]}
        tenantId="TENANT001"
      />
    );

    expect(screen.getByText("Incomplete")).toBeDefined();
  });

  it("shows a failed save on the card", async () => {
    actions.save.mockResolvedValue({
      message: "secret is required",
      ok: false,
    });

    render(
      <TenantPaymentProviderList
        held={holding([disabledPayjp])}
        locale="en"
        providers={[payjp]}
        tenantId="TENANT001"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("secret is required")).toBeDefined();
  });

  it("drops the typed secret after saving and shows only the hint", async () => {
    const leakedSecret = "plaintext-secret-value";
    actions.save.mockResolvedValue({
      message: "The Stripe settings were saved.",
      ok: true,
    });

    const { rerender } = render(stripeAlone(readyStripe));

    fireEvent.click(screen.getAllByRole("button", { name: "Change" })[0]);

    const secretInput = screen.getByLabelText<HTMLInputElement>("Secret key");
    expect(secretInput.type).toBe("password");
    expect(secretInput.value).toBe("");
    expect(screen.getByDisplayValue("whsec_••••••••WXYZ")).toBeDefined();

    fireEvent.change(secretInput, { target: { value: leakedSecret } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("The Stripe settings were saved.");
    expect(screen.queryByDisplayValue(leakedSecret)).toBeNull();

    // The save's `updateTag` redraws the page with the settings it stored.
    rerender(
      stripeAlone({
        ...readyStripe,
        fields: [
          {
            configured: true,
            hint: "sk_test_••••••••NEW1",
            name: "secret_key",
          },
          readyStripe.fields[1],
        ],
      })
    );

    expect(screen.getByDisplayValue("sk_test_••••••••NEW1")).toBeDefined();
    expect(screen.queryByDisplayValue(leakedSecret)).toBeNull();
    expect(document.body.textContent).not.toContain(leakedSecret);
  });

  // The Action carries what the form held when it was submitted, so a change
  // made while it is in flight would sit in the form unsaved.
  it("closes the fields while the save is in flight", async () => {
    actions.save.mockReturnValue(save.current.promise);

    render(
      <TenantPaymentProviderList
        held={holding([
          {
            ...readyStripe,
            fields: [
              readyStripe.fields[0],
              { configured: false, hint: "", name: "webhook_secret" },
            ],
            ready: false,
          },
        ])}
        locale="en"
        providers={[stripe]}
        tenantId="TENANT001"
      />
    );

    for (const control of submittedControls()) {
      expect(isClosed(control)).toBe(false);
    }

    fireEvent.change(screen.getByLabelText(/Webhook signing secret/u), {
      target: { value: "whsec_new" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      for (const control of submittedControls()) {
        expect(isClosed(control)).toBe(true);
      }
    });
  });

  it("shows why the providers could not be read instead of a form", () => {
    render(
      <TenantPaymentProviderList
        loadErrorMessage="Could not load the payment settings. Please try again later."
        locale="en"
        providers={registered}
        tenantId="TENANT001"
      />
    );

    expect(
      screen.getByText(
        "Could not load the payment settings. Please try again later."
      )
    ).toBeDefined();
    expect(screen.queryByRole("region", { name: "Add a provider" })).toBeNull();
    expect(screen.queryByText("Not set")).toBeNull();
  });
});
