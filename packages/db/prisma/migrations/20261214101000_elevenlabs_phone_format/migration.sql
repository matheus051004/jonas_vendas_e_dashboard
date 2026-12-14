-- Add configurable outbound SIP phone format and trunk prefix to Settings
ALTER TABLE "Settings"
  ADD COLUMN IF NOT EXISTS "elevenLabsPhoneFormat" TEXT NOT NULL DEFAULT 'e164',
  ADD COLUMN IF NOT EXISTS "elevenLabsPhoneTrunkPrefix" TEXT NOT NULL DEFAULT '99999';
