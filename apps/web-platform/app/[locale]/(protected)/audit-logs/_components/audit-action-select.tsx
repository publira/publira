import { Select } from "@publira/ui-components/select";

import { Message } from "#components/message";
import { getAuditActionOptions } from "#lib/audit-log-labels";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";

interface AuditActionSelectProps {
  /** The applied action, or `""` for every action. */
  defaultValue: string;
}

/**
 * The audit log's action filter. An applied action the console has no option
 * for, such as one a newer server records, is shown as recorded and submitted
 * with the form, so changing another filter keeps it.
 */
export const AuditActionSelect = async ({
  defaultValue,
}: AuditActionSelectProps) => {
  const locale = await getLocale();

  const [t, items] = await Promise.all([
    getMessagesFor(locale),
    getAuditActionOptions(locale),
  ]);

  return (
    // An action's name runs from two words to a sentence, so the trigger
    // takes the width of the one chosen rather than wrapping it.
    <Select
      aria-label={t("platform.audit.columns.action")}
      className="w-auto max-w-full min-w-56"
      defaultValue={defaultValue || undefined}
      items={items}
      name="action"
      placeholder={<Message message="platform.audit.all_events" />}
    />
  );
};
