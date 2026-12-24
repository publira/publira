ALTER TABLE subscriptions
    ALTER COLUMN provider SET DEFAULT 'stripe'::text;
