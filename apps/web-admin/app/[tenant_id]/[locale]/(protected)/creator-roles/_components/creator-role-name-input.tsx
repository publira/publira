import { Input } from "@publira/ui-components/input";

import { CREATOR_ROLE_NAME_MAX_LENGTH } from "#lib/creator-roles-shared";
import { getMessages } from "#lib/get-messages";

/**
 * The field a new role is named in.
 *
 * A `placeholder` cannot be a node, so this one control resolves the catalog
 * itself.
 */
export const CreatorRoleNameInput = async () => {
  const t = await getMessages();

  return (
    <Input
      className="sm:max-w-sm"
      maxLength={CREATOR_ROLE_NAME_MAX_LENGTH}
      name="name"
      placeholder={t("admin.creator_roles.form.name_placeholder")}
      required
      type="text"
    />
  );
};
