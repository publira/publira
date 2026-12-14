-- An intent opened before opened_at existed took its terms when it was
-- created, since opening it again kept them, so that is when its lifetime
-- started. A consumed intent is never read for its lifetime again and keeps
-- the default. This runs in a migration of its own so the update does not
-- hold the ACCESS EXCLUSIVE lock the column's addition takes.
UPDATE store_purchase_intents
SET opened_at = created_at
WHERE consumed_at IS NULL
    AND opened_at <> created_at;
