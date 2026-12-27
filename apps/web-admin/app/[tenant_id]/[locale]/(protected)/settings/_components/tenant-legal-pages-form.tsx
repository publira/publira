import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Combobox from "@publira/ui-components/combobox";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import { TENANT_LEGAL_PAGES_SECTION_ID } from "#lib/tenant-legal-pages-shared";
import type { TenantLegalPages } from "#lib/tenant-legal-pages-shared";

import { updateTenantLegalPagesAction } from "../_lib/legal-pages-actions";
import * as SettingsCard from "./settings-card";
import * as LegalPage from "./tenant-legal-page-picker";

interface TenantLegalPagesFormProps {
  canEdit: boolean;
  /** The saved nominations, absent when the read failed. */
  initialPages?: TenantLegalPages;
  loadErrorMessage?: string;
  /** Every published page of the tenant. */
  publishedPages: LegalPage.Option[];
  pagesErrorMessage?: string;
  tenantId: string;
}

export const TenantLegalPagesForm = ({
  canEdit,
  initialPages,
  loadErrorMessage,
  pagesErrorMessage,
  publishedPages,
  tenantId,
}: TenantLegalPagesFormProps) => {
  const termsPage = initialPages?.termsPage;
  const privacyPage = initialPages?.privacyPage;

  return (
    <SettingsCard.Root
      canEdit={canEdit}
      // Without the page list the pickers could offer nothing but "None".
      disabled={Boolean(pagesErrorMessage)}
      loadErrorMessage={loadErrorMessage}
    >
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title id={TENANT_LEGAL_PAGES_SECTION_ID}>
            <Suspense fallback={<SkeletonLine className="h-5 w-48" />}>
              <Message message="admin.settings.legal_pages.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.settings.legal_pages.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <SettingsCard.Form action={updateTenantLegalPagesAction}>
        <input name="tenant_id" type="hidden" value={tenantId} />

        <SettingsCard.Fieldset>
          <StoredFields stored={initialPages}>
            <Field.Root>
              <Field.Label>
                <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                  <Message message="admin.settings.legal_pages.terms" />
                </Suspense>
              </Field.Label>
              <Field.Content>
                <LegalPage.Root initialPageId={termsPage?.pageId ?? ""}>
                  <LegalPage.Combobox
                    name="terms_page_id"
                    nominated={termsPage}
                    publishedPages={publishedPages}
                  >
                    <Combobox.Popup>
                      <Combobox.Empty>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-40" />}
                        >
                          <Message message="admin.settings.legal_pages.empty" />
                        </Suspense>
                      </Combobox.Empty>
                      <Combobox.Items />
                    </Combobox.Popup>
                  </LegalPage.Combobox>
                  {termsPage && !termsPage.published ? (
                    <LegalPage.WhileSelected pageId={termsPage.pageId}>
                      <FormMessage variant="destructive">
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-72" />}
                        >
                          <Message
                            message="admin.settings.legal_pages.unpublished"
                            values={{ title: termsPage.title }}
                          />
                        </Suspense>
                      </FormMessage>
                    </LegalPage.WhileSelected>
                  ) : null}
                </LegalPage.Root>
                <ActionForm.FieldError name="terms_page_id" />
                <Field.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                    <Message message="admin.settings.legal_pages.terms_description" />
                  </Suspense>
                </Field.Description>
              </Field.Content>
            </Field.Root>

            <Field.Root>
              <Field.Label>
                <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                  <Message message="admin.settings.legal_pages.privacy" />
                </Suspense>
              </Field.Label>
              <Field.Content>
                <LegalPage.Root initialPageId={privacyPage?.pageId ?? ""}>
                  <LegalPage.Combobox
                    name="privacy_page_id"
                    nominated={privacyPage}
                    publishedPages={publishedPages}
                  >
                    <Combobox.Popup>
                      <Combobox.Empty>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-40" />}
                        >
                          <Message message="admin.settings.legal_pages.empty" />
                        </Suspense>
                      </Combobox.Empty>
                      <Combobox.Items />
                    </Combobox.Popup>
                  </LegalPage.Combobox>
                  {privacyPage && !privacyPage.published ? (
                    <LegalPage.WhileSelected pageId={privacyPage.pageId}>
                      <FormMessage variant="destructive">
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-72" />}
                        >
                          <Message
                            message="admin.settings.legal_pages.unpublished"
                            values={{ title: privacyPage.title }}
                          />
                        </Suspense>
                      </FormMessage>
                    </LegalPage.WhileSelected>
                  ) : null}
                </LegalPage.Root>
                <ActionForm.FieldError name="privacy_page_id" />
                <Field.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                    <Message message="admin.settings.legal_pages.privacy_description" />
                  </Suspense>
                </Field.Description>
              </Field.Content>
            </Field.Root>
          </StoredFields>
        </SettingsCard.Fieldset>

        <SettingsCard.Notices>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.settings.legal_pages.load_error_hint" />
          </Suspense>
        </SettingsCard.Notices>

        {pagesErrorMessage ? (
          <FormMessage variant="destructive">{pagesErrorMessage}</FormMessage>
        ) : null}

        <SettingsCard.Actions>
          <Suspense fallback={<SkeletonButton className="w-56" />}>
            <SettingsCard.Submit>
              <SettingsCard.SubmitLabel>
                <Message message="admin.settings.legal_pages.submit" />
              </SettingsCard.SubmitLabel>
            </SettingsCard.Submit>
          </Suspense>
        </SettingsCard.Actions>
      </SettingsCard.Form>
    </SettingsCard.Root>
  );
};
