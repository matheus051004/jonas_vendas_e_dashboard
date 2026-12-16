-- AlterTable
ALTER TABLE "Settings" ADD COLUMN IF NOT EXISTS "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo';

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProspectLead_calledAt_idx" ON "ProspectLead"("calledAt");
