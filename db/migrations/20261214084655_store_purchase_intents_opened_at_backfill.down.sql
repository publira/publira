-- Nothing to undo: the values the up replaced were only the instant the
-- previous migration ran, and the down of that migration drops the column.
SELECT 1;
