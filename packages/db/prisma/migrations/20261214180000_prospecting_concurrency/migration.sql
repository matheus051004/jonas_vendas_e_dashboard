-- AlterTable
ALTER TABLE "Settings" ADD COLUMN IF NOT EXISTS "prospectingConcurrency" INTEGER NOT NULL DEFAULT 1;
