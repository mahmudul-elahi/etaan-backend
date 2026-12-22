-- CreateEnum
CREATE TYPE "CategoryKind" AS ENUM ('audience', 'group', 'category', 'collection');

-- CreateEnum
CREATE TYPE "CollectionRule" AS ENUM ('new', 'best_sellers', 'sale');

-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('draft', 'active', 'archived');

-- CreateEnum
CREATE TYPE "NewsletterStatus" AS ENUM ('pending', 'confirmed', 'unsubscribed');

-- CreateEnum
CREATE TYPE "StaffRole" AS ENUM ('owner', 'admin', 'catalogManager', 'orderManager', 'support', 'contentEditor', 'viewer');

-- CreateEnum
CREATE TYPE "StaffTheme" AS ENUM ('light', 'dark');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('created', 'updated', 'deleted', 'changedStatus', 'changedStock', 'signedIn', 'signedOut');

-- AlterTable
ALTER TABLE "OtpCode" ADD COLUMN     "purpose" TEXT NOT NULL DEFAULT 'login';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailVerified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "firstName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "lastName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "phoneVerified" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Category" (
    "path" TEXT NOT NULL,
    "kind" "CategoryKind" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "seoTitle" TEXT,
    "seoDescription" TEXT,
    "parentPath" TEXT,
    "rule" "CollectionRule",
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "sizeSet" TEXT,
    "position" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "formerPaths" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "Category_pkey" PRIMARY KEY ("path")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "slug" TEXT NOT NULL,
    "formerSlugs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "details" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "care" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "categoryPath" TEXT NOT NULL,
    "ageGroupPath" TEXT,
    "productType" TEXT NOT NULL,
    "fit" TEXT,
    "season" TEXT,
    "status" "ProductStatus" NOT NULL DEFAULT 'draft',
    "colours" TEXT[],
    "sizeSet" TEXT NOT NULL,
    "sizes" TEXT[],
    "price" INTEGER NOT NULL,
    "compareAtPrice" INTEGER,
    "lowStockThreshold" INTEGER NOT NULL DEFAULT 5,
    "modelSize" TEXT,
    "modelHeightCm" INTEGER,
    "seoTitle" TEXT,
    "seoDescription" TEXT,
    "salesRank" INTEGER NOT NULL DEFAULT 999,
    "everPublished" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductSku" (
    "productId" TEXT NOT NULL,
    "colour" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "qty" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ProductSku_pkey" PRIMARY KEY ("productId","colour","size")
);

-- CreateTable
CREATE TABLE "ProductPhoto" (
    "id" UUID NOT NULL,
    "productId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "colour" TEXT NOT NULL,
    "alt" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "src" TEXT,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,

    CONSTRAINT "ProductPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlashSale" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "href" TEXT NOT NULL DEFAULT '/c/sale',
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlashSale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlashSaleItem" (
    "flashSaleId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "price" INTEGER NOT NULL,

    CONSTRAINT "FlashSaleItem_pkey" PRIMARY KEY ("flashSaleId","productId")
);

-- CreateTable
CREATE TABLE "CatalogState" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "revision" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CatalogState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentPage" (
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "blocks" JSONB NOT NULL,
    "faq" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentPage_pkey" PRIMARY KEY ("slug")
);

-- CreateTable
CREATE TABLE "SiteSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "NewsletterSubscriber" (
    "email" TEXT NOT NULL,
    "status" "NewsletterStatus" NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NewsletterSubscriber_pkey" PRIMARY KEY ("email")
);

-- CreateTable
CREATE TABLE "AuthSession" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "staffId" TEXT,
    "remember" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthToken" (
    "refreshHash" TEXT NOT NULL,
    "accessHash" TEXT NOT NULL,
    "sessionId" UUID NOT NULL,
    "accessExpiresAt" TIMESTAMP(3) NOT NULL,
    "refreshExpiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "AuthToken_pkey" PRIMARY KEY ("refreshHash")
);

-- CreateTable
CREATE TABLE "Staff" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "StaffRole" NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "totpSecret" TEXT NOT NULL,
    "lastTotpStep" INTEGER NOT NULL DEFAULT 0,
    "theme" "StaffTheme",
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEntry" (
    "id" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "actorRole" "StaffRole" NOT NULL,
    "action" "AuditAction" NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "entityLabel" TEXT NOT NULL,
    "changes" JSONB NOT NULL DEFAULT '[]',
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "AuditEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Category_parentPath_idx" ON "Category"("parentPath");

-- CreateIndex
CREATE UNIQUE INDEX "Product_seq_key" ON "Product"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "Product_slug_key" ON "Product"("slug");

-- CreateIndex
CREATE INDEX "Product_categoryPath_idx" ON "Product"("categoryPath");

-- CreateIndex
CREATE INDEX "Product_ageGroupPath_idx" ON "Product"("ageGroupPath");

-- CreateIndex
CREATE UNIQUE INDEX "ProductPhoto_productId_position_key" ON "ProductPhoto"("productId", "position");

-- CreateIndex
CREATE INDEX "FlashSale_endsAt_idx" ON "FlashSale"("endsAt");

-- CreateIndex
CREATE INDEX "FlashSaleItem_productId_idx" ON "FlashSaleItem"("productId");

-- CreateIndex
CREATE INDEX "AuthSession_userId_idx" ON "AuthSession"("userId");

-- CreateIndex
CREATE INDEX "AuthSession_staffId_idx" ON "AuthSession"("staffId");

-- CreateIndex
CREATE INDEX "AuthSession_endsAt_idx" ON "AuthSession"("endsAt");

-- CreateIndex
CREATE UNIQUE INDEX "AuthToken_accessHash_key" ON "AuthToken"("accessHash");

-- CreateIndex
CREATE INDEX "AuthToken_sessionId_idx" ON "AuthToken"("sessionId");

-- CreateIndex
CREATE INDEX "AuthToken_refreshExpiresAt_idx" ON "AuthToken"("refreshExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Staff_email_key" ON "Staff"("email");

-- CreateIndex
CREATE INDEX "AuditEntry_at_idx" ON "AuditEntry"("at");

-- CreateIndex
CREATE INDEX "AuditEntry_entityType_entityId_at_idx" ON "AuditEntry"("entityType", "entityId", "at");

-- CreateIndex
CREATE INDEX "AuditEntry_actorId_at_idx" ON "AuditEntry"("actorId", "at");

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_parentPath_fkey" FOREIGN KEY ("parentPath") REFERENCES "Category"("path") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_categoryPath_fkey" FOREIGN KEY ("categoryPath") REFERENCES "Category"("path") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_ageGroupPath_fkey" FOREIGN KEY ("ageGroupPath") REFERENCES "Category"("path") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductSku" ADD CONSTRAINT "ProductSku_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductPhoto" ADD CONSTRAINT "ProductPhoto_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlashSaleItem" ADD CONSTRAINT "FlashSaleItem_flashSaleId_fkey" FOREIGN KEY ("flashSaleId") REFERENCES "FlashSale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlashSaleItem" ADD CONSTRAINT "FlashSaleItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthToken" ADD CONSTRAINT "AuthToken_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AuthSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- CreateEnum
CREATE TYPE "GarmentDiagram" AS ENUM ('top', 'bottom');

-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "ageSizeSet" TEXT;

-- CreateTable
CREATE TABLE "Colour" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "swatch" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "Colour_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "Fit" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "Fit_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "Season" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "Season_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "ProductType" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "bottoms" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ProductType_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "SizeSet" (
    "id" TEXT NOT NULL,
    "sizes" TEXT[],
    "position" INTEGER NOT NULL,

    CONSTRAINT "SizeSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SizeGuide" (
    "id" TEXT NOT NULL,
    "sizeSetId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "diagram" "GarmentDiagram" NOT NULL,
    "measurements" JSONB NOT NULL,
    "sizes" JSONB NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "SizeGuide_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SizeGuide_sizeSetId_idx" ON "SizeGuide"("sizeSetId");

-- AddForeignKey
ALTER TABLE "SizeGuide" ADD CONSTRAINT "SizeGuide_sizeSetId_fkey" FOREIGN KEY ("sizeSetId") REFERENCES "SizeSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Guards the app's rules in the database too.
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_one_owner" CHECK (("userId" IS NULL) <> ("staffId" IS NULL));
ALTER TABLE "ProductSku" ADD CONSTRAINT "ProductSku_qty_not_negative" CHECK ("qty" >= 0);
ALTER TABLE "Product" ADD CONSTRAINT "Product_price_positive" CHECK ("price" > 0 AND ("compareAtPrice" IS NULL OR "compareAtPrice" > "price"));

-- The one row that catalogue writes lock and count up.
INSERT INTO "CatalogState" ("id", "revision") VALUES (1, 0);
