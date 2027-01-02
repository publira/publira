/**
 * The purchase `db/seeds/scenarios/990_docs_purchases.sql` adds to the
 * promotion codes tenant for the documentation's screenshots.
 */

export const DOCS_PURCHASES_SCENARIO = "990_docs_purchases";

/** One reader's purchase of the rest of the series, both its episodes. */
export const DOCS_BUNDLE_PURCHASE = {
  episodeTitles: ["Promotion Episode 001-01", "Promotion Episode 001-02"],
  id: "018f1990-0003-7000-8000-000000000001",
} as const;
