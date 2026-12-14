-- Additive migration: analytics Event table and NpsResponse table.
-- No existing columns or constraints are modified.

CREATE TABLE "Event" (
  "id"        SERIAL PRIMARY KEY,
  "userId"    INTEGER,
  "kind"      TEXT NOT NULL,
  "country"   TEXT,
  "meta"      JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "Event_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL
);

CREATE INDEX "Event_kind_createdAt_idx" ON "Event"("kind", "createdAt");
CREATE INDEX "Event_userId_kind_idx"    ON "Event"("userId", "kind");

CREATE TABLE "NpsResponse" (
  "userId"    INTEGER PRIMARY KEY,
  "score"     INTEGER NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "NpsResponse_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE,
  CONSTRAINT "NpsResponse_score_check" CHECK ("score" >= 0 AND "score" <= 10)
);
