-- AlterTable
ALTER TABLE "MediaFile" ADD COLUMN     "posterKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "MediaFile_posterKey_key" ON "MediaFile"("posterKey");
