ALTER TABLE photos ADD COLUMN IF NOT EXISTS object_key text;
ALTER TABLE photos ALTER COLUMN image DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS photo_object_key ON photos(object_key);
