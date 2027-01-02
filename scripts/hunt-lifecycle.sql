BEGIN;
ALTER TABLE hunts ADD COLUMN IF NOT EXISTS ended_at text;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS left_at text;
GRANT UPDATE (ended_at) ON hunts TO scout_web;
GRANT UPDATE (left_at) ON memberships TO scout_web;
GRANT UPDATE (secret) ON players TO scout_web;
COMMIT;
