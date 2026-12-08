-- Validates the CHECK constraints the previous migration added NOT VALID. It
-- is a file of its own because golang-migrate runs one file as one
-- transaction: on its own, VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE,
-- which lets reads and writes go on while it scans each table. Each constraint
-- is looser than the one it replaced, so every row already there passes it.
ALTER TABLE ONLY royalty_statement_lines
    VALIDATE CONSTRAINT royalty_statement_lines_amounts_check;

ALTER TABLE ONLY royalty_statement_lines
    VALIDATE CONSTRAINT royalty_statement_lines_payout_check;

ALTER TABLE ONLY royalty_statement_lines
    VALIDATE CONSTRAINT royalty_statement_lines_tax_check;

ALTER TABLE ONLY royalty_statements
    VALIDATE CONSTRAINT royalty_statements_amounts_check;
