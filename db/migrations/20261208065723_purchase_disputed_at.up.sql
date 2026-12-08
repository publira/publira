-- A dispute keeps the purchase revoked while the reader's bank holds the
-- money, but the reason a revocation records is the first one: a purchase a
-- refund or staff revoked before the dispute keeps that reason, and taking
-- the refund back would open it again. The instant the dispute was reported
-- is recorded apart from the reason, so that nothing taking back a refund
-- lifts the revocation of a disputed purchase.

-- COLUMN: purchases disputed_at
-- When the provider first reported a dispute on the purchase's payment,
-- whether the notification opened it or already decided it. NULL is a
-- purchase no dispute has been reported on since this column was added; a
-- purchase revoked for a dispute before then still says so in
-- revocation_reason, and one lost to a dispute in dispute_lost_at.
ALTER TABLE purchases
    ADD COLUMN disputed_at timestamp with time zone;
