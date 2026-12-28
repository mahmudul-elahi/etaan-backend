-- CreateEnum
CREATE TYPE "DiscountScope" AS ENUM ('all', 'products', 'categories');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "StockReason" ADD VALUE 'damaged';
ALTER TYPE "StockReason" ADD VALUE 'lost';
ALTER TYPE "StockReason" ADD VALUE 'found';
ALTER TYPE "StockReason" ADD VALUE 'gift';
ALTER TYPE "StockReason" ADD VALUE 'other';

-- AlterTable
ALTER TABLE "Discount" ADD COLUMN     "banner" JSONB,
ADD COLUMN     "scope" "DiscountScope" NOT NULL DEFAULT 'all';

-- AlterTable
ALTER TABLE "FlashSale" ADD COLUMN     "banner" JSONB;

-- AlterTable
ALTER TABLE "OrderLine" ADD COLUMN     "discounted" BOOLEAN;

-- CreateTable
CREATE TABLE "DiscountProduct" (
    "discountId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,

    CONSTRAINT "DiscountProduct_pkey" PRIMARY KEY ("discountId","productId")
);

-- CreateTable
CREATE TABLE "DiscountCategory" (
    "discountId" TEXT NOT NULL,
    "categoryPath" TEXT NOT NULL,

    CONSTRAINT "DiscountCategory_pkey" PRIMARY KEY ("discountId","categoryPath")
);

-- CreateIndex
CREATE INDEX "DiscountProduct_productId_idx" ON "DiscountProduct"("productId");

-- CreateIndex
CREATE INDEX "DiscountCategory_categoryPath_idx" ON "DiscountCategory"("categoryPath");

-- AddForeignKey
ALTER TABLE "DiscountProduct" ADD CONSTRAINT "DiscountProduct_discountId_fkey" FOREIGN KEY ("discountId") REFERENCES "Discount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscountProduct" ADD CONSTRAINT "DiscountProduct_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscountCategory" ADD CONSTRAINT "DiscountCategory_discountId_fkey" FOREIGN KEY ("discountId") REFERENCES "Discount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscountCategory" ADD CONSTRAINT "DiscountCategory_categoryPath_fkey" FOREIGN KEY ("categoryPath") REFERENCES "Category"("path") ON DELETE CASCADE ON UPDATE CASCADE;
