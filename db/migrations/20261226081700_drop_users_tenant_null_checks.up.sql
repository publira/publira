-- NOT NULL on users.tenant_id says what each of these checks did: the one its
-- SET NOT NULL rested on, and the two that refused an icon to a user without a
-- tenant.
ALTER TABLE ONLY users
    DROP CONSTRAINT users_tenant_id_not_null_check,
    DROP CONSTRAINT users_icon_image_id_tenant_check,
    DROP CONSTRAINT users_icon_preset_id_tenant_check;
