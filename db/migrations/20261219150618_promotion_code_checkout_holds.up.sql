CREATE TABLE promotion_code_checkout_holds (
    tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    checkout_id text NOT NULL,
    user_id uuid NOT NULL,
    promotion_code_id uuid NOT NULL,
    episode_id uuid,
    volume_id uuid,
    kind character varying(16) NOT NULL,
    closed boolean NOT NULL,
    PRIMARY KEY (tenant_id, checkout_id),
    FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, promotion_code_id) REFERENCES promotion_codes(tenant_id, id) ON DELETE CASCADE,
    CONSTRAINT promotion_code_checkout_holds_sale_check CHECK (num_nonnulls(episode_id, volume_id) = 1),
    CONSTRAINT promotion_code_checkout_holds_kind_check CHECK (kind IN ('purchase', 'rental'))
);

CREATE INDEX idx_promotion_code_checkout_holds_tenant_code_reader ON promotion_code_checkout_holds (tenant_id, promotion_code_id, user_id);
CREATE INDEX idx_promotion_code_checkout_holds_tenant_reader ON promotion_code_checkout_holds (tenant_id, user_id);

ALTER TABLE promotion_code_checkout_holds ENABLE ROW LEVEL SECURITY;
CREATE POLICY promotion_code_checkout_holds_tenant_isolation ON promotion_code_checkout_holds
    USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
