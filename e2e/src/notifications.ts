import { quoteSqlLiteral, runSql } from "./db";

/** A notification as the worker files it, before a screen words it. */
interface DeliveredNotification {
  payload: Readonly<Record<string, string>>;
  subjectKey: string;
  type: string;
}

/**
 * Leave `userPublicId`, a user of a tenant, with an empty inbox. The read
 * marks go with the notifications they are on.
 *
 * One account at a time: the tenant console's and the storefront's bell specs
 * run beside each other on accounts of the same tenant.
 */
export const clearNotifications = (userPublicId: string): void => {
  runSql(`
    DELETE FROM notifications
    WHERE user_id = (
      SELECT id FROM users WHERE public_id = ${quoteSqlLiteral(userPublicId)}
    );
  `);
};

/** File an unread notification for `userPublicId`, a user of a tenant. */
export const deliverNotification = (
  userPublicId: string,
  {
    category,
    payload,
    subjectKey,
    type,
  }: DeliveredNotification & { category: "announcements" | "staff" }
): void => {
  runSql(`
    INSERT INTO notifications (
      id, tenant_id, user_id, notification_type, subject_key, payload, category
    )
    SELECT
      uuidv7(),
      tenant_id,
      id,
      ${quoteSqlLiteral(type)},
      ${quoteSqlLiteral(subjectKey)},
      ${quoteSqlLiteral(JSON.stringify(payload))}::jsonb,
      ${quoteSqlLiteral(category)}
    FROM users
    WHERE public_id = ${quoteSqlLiteral(userPublicId)};
  `);
};

/** {@link clearNotifications} for a platform operator. */
export const clearPlatformNotifications = (operatorPublicId: string): void => {
  runSql(`
    DELETE FROM platform_notifications
    WHERE platform_user_id = (
      SELECT id FROM platform_users
      WHERE public_id = ${quoteSqlLiteral(operatorPublicId)}
    );
  `);
};

/** {@link deliverNotification} for a platform operator. */
export const deliverPlatformNotification = (
  operatorPublicId: string,
  { payload, subjectKey, type }: DeliveredNotification
): void => {
  runSql(`
    INSERT INTO platform_notifications (
      id, platform_user_id, notification_type, subject_key, payload
    )
    SELECT
      uuidv7(),
      id,
      ${quoteSqlLiteral(type)},
      ${quoteSqlLiteral(subjectKey)},
      ${quoteSqlLiteral(JSON.stringify(payload))}::jsonb
    FROM platform_users
    WHERE public_id = ${quoteSqlLiteral(operatorPublicId)};
  `);
};
