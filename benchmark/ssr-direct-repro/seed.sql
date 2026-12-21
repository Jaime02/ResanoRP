-- Row counts of the tables a parts list reads in a real shop database (3,647 parts), generated, not copied
CREATE TABLE client (id integer PRIMARY KEY, name text NOT NULL);
INSERT INTO client SELECT i, 'Client ' || lpad(i::text, 4, '0') FROM generate_series(1, 140) i;

CREATE TABLE part (id integer PRIMARY KEY, description text NOT NULL);
INSERT INTO part SELECT i, 'Part ' || lpad(i::text, 5, '0') FROM generate_series(1, 3647) i;

CREATE TABLE part_reference (id integer PRIMARY KEY, "partId" integer NOT NULL REFERENCES part (id), reference text NOT NULL);
INSERT INTO part_reference SELECT i, 1 + (i % 3647), 'REF-' || i FROM generate_series(1, 4149) i;

CREATE TABLE delivery_note_line (id integer PRIMARY KEY, "partId" integer NOT NULL REFERENCES part (id), quantity integer NOT NULL);
INSERT INTO delivery_note_line SELECT i, 1 + (i % 3647), 1 + (i % 50) FROM generate_series(1, 26868) i;

CREATE INDEX ON part_reference ("partId");
CREATE INDEX ON delivery_note_line ("partId");
ANALYZE;
