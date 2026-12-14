-- Additive migration: KYC tier/status on User, KycCheck audit table.
-- No existing columns or constraints are modified.

ALTER TABLE "User"
  ADD COLUMN "kycTier"   INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "kycStatus" TEXT    NOT NULL DEFAULT 'none';
-- kycStatus: none | pending | verified | rejected

CREATE TABLE "KycCheck" (
  "id"          SERIAL PRIMARY KEY,
  "userId"      INTEGER NOT NULL,
  "kind"        TEXT    NOT NULL,        -- 'name_match' | 'account_uniqueness'
  "provider"    TEXT    NOT NULL,        -- provider name, e.g. 'paystack' | 'mock'
  "providerRef" TEXT,                    -- opaque reference from provider, no raw data
  "result"      JSONB   NOT NULL DEFAULT '{}',  -- { matched, ratio } — NO raw names/IDs
  "createdAt"   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "KycCheck_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE
);

CREATE INDEX "KycCheck_userId_idx"    ON "KycCheck"("userId");
CREATE INDEX "KycCheck_createdAt_idx" ON "KycCheck"("createdAt");
