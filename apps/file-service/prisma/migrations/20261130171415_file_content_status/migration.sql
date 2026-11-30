-- CreateEnum
CREATE TYPE "file_content_status" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- AlterTable
ALTER TABLE "files" ADD COLUMN     "content_status" "file_content_status" NOT NULL DEFAULT 'PENDING';

-- CreateIndex
CREATE INDEX "files_content_status_updatedAt_idx" ON "files"("content_status", "updatedAt");

-- Files that existed before verification were already being served: keep serving them. Only new
-- uploads start PENDING and wait for the verification worker.
UPDATE "files" SET "content_status" = 'VERIFIED';
