-- Add option to always include the 9th digit in outbound SIP phone numbers (including landlines)
ALTER TABLE "Settings"
  ADD COLUMN IF NOT EXISTS "elevenLabsPhoneAlwaysAddNine" BOOLEAN NOT NULL DEFAULT false;
