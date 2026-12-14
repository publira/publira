-- COLUMN: store_purchase_intents opened_at
-- When the intent was opened, which its terms date from. A store transaction
-- charged more than the intent's lifetime after it does not consume the
-- intent, so terms that have since ended cannot be bought on long after they
-- were offered. The default is what a row inserted by the release before
-- gets; the rows already here are given their created_at by the next
-- migration, outside the lock this one takes.
ALTER TABLE store_purchase_intents
    ADD COLUMN opened_at timestamp with time zone DEFAULT now() NOT NULL;

-- COLUMN: store_purchase_intents superseded_at
-- Set, with consumed_at, when the reader asked for the same item and product
-- after the intent's lifetime and a new intent was opened on the terms in
-- force then. consumed_at takes the intent out of idx_store_purchase_intents_open
-- so the new one can be opened; this says no purchase consumed it, so a
-- transaction the store charged on it while it lived can still be confirmed
-- on the terms it holds, which clears this again.
ALTER TABLE store_purchase_intents
    ADD COLUMN superseded_at timestamp with time zone;
