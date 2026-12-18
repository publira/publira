-- TABLE: secret_seal_state
-- Holds a row once `publiractl db reseal` has sealed every stored value in a
-- v2 envelope, bound to the tenant and the column it is stored for. An install
-- seals nothing in a v1 envelope after that, so from then on a v1 envelope in
-- a row is one written in from somewhere else, and the processes refuse to
-- open it. Only the schema's owner writes the row: the seed grants the app
-- roles nothing but SELECT, so a connection that can write sealed values
-- cannot take the refusal back.
CREATE TABLE secret_seal_state (
    singleton boolean DEFAULT true NOT NULL,
    v1_refused_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT secret_seal_state_pkey PRIMARY KEY (singleton),
    CONSTRAINT secret_seal_state_singleton_check CHECK (singleton)
);
