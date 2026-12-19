-- The sales a reader has started paying for with a promotion code through a
-- payment provider and not paid for yet. Each one counts toward the code's
-- limit for that reader until the purchase it makes is recorded or the
-- checkout can no longer be paid, so a reader who opens several checkouts
-- before paying for any of them cannot pay for more of them at the discount
-- than the limit allows. A store purchase needs no hold: its open intent names
-- the code and is counted instead.

-- TABLE: promotion_code_holds
CREATE TABLE promotion_code_holds (
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    promotion_code_id uuid NOT NULL,
    -- The sale the hold is for: an episode bought or rented, or a volume.
    -- Starting the same sale again moves the hold's expiry rather than adding
    -- a second hold. A deleted episode or volume leaves its hold to expire.
    episode_id uuid,
    volume_id uuid,
    kind character varying(16) NOT NULL,
    -- When the checkout last started can no longer be paid, at the latest.
    expires_at timestamp with time zone NOT NULL,
    -- The attempt that last started the sale, so an attempt whose checkout
    -- did not start deletes the hold it made only while no other attempt has
    -- started the sale since.
    attempt_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT promotion_code_holds_sale_check CHECK ((num_nonnulls(episode_id, volume_id) = 1)),
    CONSTRAINT promotion_code_holds_kind_check CHECK (((kind)::text = ANY ((ARRAY['purchase'::character varying, 'rental'::character varying])::text[])))
);

-- CONSTRAINT: promotion_code_holds promotion_code_holds_sale_key
-- One hold for each sale a reader starts with a code. It leads with the code
-- and the reader, which the limit is counted by, and serves the foreign key
-- to the code as well.
ALTER TABLE ONLY promotion_code_holds
    ADD CONSTRAINT promotion_code_holds_sale_key UNIQUE NULLS NOT DISTINCT (tenant_id, promotion_code_id, user_id, episode_id, volume_id, kind);

-- INDEX: promotion_code_holds idx_promotion_code_holds_tenant_user
-- The foreign key to the reader, whose account takes its holds with it.
CREATE INDEX idx_promotion_code_holds_tenant_user ON promotion_code_holds USING btree (tenant_id, user_id);

-- FK CONSTRAINT: promotion_code_holds promotion_code_holds_tenant_id_fkey
ALTER TABLE ONLY promotion_code_holds
    ADD CONSTRAINT promotion_code_holds_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

-- FK CONSTRAINT: promotion_code_holds promotion_code_holds_tenant_user_id_fkey
ALTER TABLE ONLY promotion_code_holds
    ADD CONSTRAINT promotion_code_holds_tenant_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE;

-- FK CONSTRAINT: promotion_code_holds promotion_code_holds_tenant_promotion_code_id_fkey
-- A code is deleted for good only with what it targets, once no purchase
-- redeemed it, and takes its holds with it.
ALTER TABLE ONLY promotion_code_holds
    ADD CONSTRAINT promotion_code_holds_tenant_promotion_code_id_fkey FOREIGN KEY (tenant_id, promotion_code_id) REFERENCES promotion_codes(tenant_id, id) ON DELETE CASCADE;

-- ROW SECURITY: promotion_code_holds
ALTER TABLE promotion_code_holds ENABLE ROW LEVEL SECURITY;

-- POLICY: promotion_code_holds promotion_code_holds_tenant_isolation
CREATE POLICY promotion_code_holds_tenant_isolation ON promotion_code_holds USING ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid)) WITH CHECK ((tenant_id = (NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text))::uuid));
