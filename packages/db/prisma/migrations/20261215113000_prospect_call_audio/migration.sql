-- AlterTable
ALTER TABLE "ProspectLead" ADD COLUMN IF NOT EXISTS "callAudioMessageId" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProspectLead_callAudioMessageId_idx" ON "ProspectLead"("callAudioMessageId");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ProspectLead_callAudioMessageId_fkey'
  ) THEN
    ALTER TABLE "ProspectLead"
      ADD CONSTRAINT "ProspectLead_callAudioMessageId_fkey"
      FOREIGN KEY ("callAudioMessageId") REFERENCES "Message"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
