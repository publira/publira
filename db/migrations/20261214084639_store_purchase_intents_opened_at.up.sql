-- COLUMN: store_purchase_intents opened_at
-- When the intent took the terms it holds: when it was opened, or when it was
-- opened again after its lifetime ran out and took the terms in force then.
-- A store transaction made more than the lifetime after it does not consume
-- the intent, so terms that have since ended cannot be bought on long after
-- they were offered. The default is what a row inserted by the release
-- before gets; the rows already here are given their created_at by the next
-- migration, outside the lock this one takes.
ALTER TABLE store_purchase_intents
    ADD COLUMN opened_at timestamp with time zone DEFAULT now() NOT NULL;
