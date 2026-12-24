-- The record of what `db reseal` has found every stored value to be. The table
-- is qualified, so that a temporary table of the same name, which any app role
-- may create, does not answer in its place.
-- name: RefusesUnboundSecrets :one
SELECT EXISTS (
    SELECT 1
    FROM public.secret_seal_state
) AS refused;

-- name: RefusesPlaintextSecrets :one
SELECT EXISTS (
    SELECT 1
    FROM public.secret_seal_state
    WHERE plaintext_refused_at IS NOT NULL
) AS refused;

-- name: RecordEverySecretSealed :exec
INSERT INTO public.secret_seal_state AS state (plaintext_refused_at)
VALUES (now())
ON CONFLICT (singleton) DO UPDATE
SET plaintext_refused_at = EXCLUDED.plaintext_refused_at
WHERE state.plaintext_refused_at IS NULL;
