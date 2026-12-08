-- A validated constraint cannot be marked NOT VALID again, so each is recreated
-- as the previous migration left it.
ALTER TABLE ONLY royalty_statement_lines
    DROP CONSTRAINT royalty_statement_lines_amounts_check,
    ADD CONSTRAINT royalty_statement_lines_amounts_check CHECK ((((adjusted_statement_id IS NULL) AND (adjusted_line_number IS NULL) AND (sale_count > 0) AND (refunded_amount >= 0) AND (gross_amount >= refunded_amount)) OR ((adjusted_statement_id IS NOT NULL) AND (adjusted_line_number IS NOT NULL)))) NOT VALID;

ALTER TABLE ONLY royalty_statement_lines
    DROP CONSTRAINT royalty_statement_lines_payout_check,
    ADD CONSTRAINT royalty_statement_lines_payout_check CHECK ((((adjusted_statement_id IS NULL) AND (payout_amount = (((gross_amount - refunded_amount) * share_bps) / 10000))) OR (adjusted_statement_id IS NOT NULL))) NOT VALID;

ALTER TABLE ONLY royalty_statement_lines
    DROP CONSTRAINT royalty_statement_lines_tax_check,
    ADD CONSTRAINT royalty_statement_lines_tax_check CHECK ((((tax_rate_bps IS NULL) AND (tax_amount IS NULL)) OR ((tax_rate_bps >= 1) AND (tax_rate_bps <= 10000) AND (((adjusted_statement_id IS NULL) AND (tax_amount = tax_included(payout_amount, tax_rate_bps))) OR ((adjusted_statement_id IS NOT NULL) AND (tax_amount IS NOT NULL)))))) NOT VALID;

ALTER TABLE ONLY royalty_statements
    DROP CONSTRAINT royalty_statements_amounts_check,
    ADD CONSTRAINT royalty_statements_amounts_check CHECK (((total_gross >= 0) AND (total_refunded >= 0))) NOT VALID;
