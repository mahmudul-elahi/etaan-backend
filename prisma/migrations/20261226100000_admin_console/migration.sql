-- CreateEnum
CREATE TYPE "PaymentDirection" AS ENUM ('in', 'out');

-- CreateEnum
CREATE TYPE "PayMethod" AS ENUM ('cash', 'bkash', 'nagad', 'rocket', 'bank', 'courier');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('matched', 'short', 'over', 'explained');

-- CreateEnum
CREATE TYPE "UnfinishedResult" AS ENUM ('open', 'no_answer', 'not_interested', 'ordered');

-- CreateEnum
CREATE TYPE "OrderSource" AS ENUM ('web', 'phone', 'facebook', 'instagram', 'whatsapp', 'walk_in');

-- CreateEnum
CREATE TYPE "CallResult" AS ENUM ('confirmed', 'no_answer', 'later', 'wrong_number');

-- CreateEnum
CREATE TYPE "DiscountKind" AS ENUM ('percent', 'amount', 'free_delivery');

-- CreateEnum
CREATE TYPE "ReturnKind" AS ENUM ('return', 'exchange');

-- CreateEnum
CREATE TYPE "ReturnStatus" AS ENUM ('open', 'received', 'refunding', 'done', 'cancelled');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('requested', 'approved', 'rejected', 'paid');

-- CreateEnum
CREATE TYPE "RefundMethod" AS ENUM ('bkash', 'nagad', 'cash');

-- CreateEnum
CREATE TYPE "StockReason" AS ENUM ('order', 'cancelled', 'return', 'purchase', 'count', 'correction', 'import');

-- CreateEnum
CREATE TYPE "PurchaseStatus" AS ENUM ('draft', 'received', 'cancelled');

-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM ('order', 'lowStock', 'refund', 'payout', 'unfinished', 'task');

-- CreateEnum
CREATE TYPE "TaskAbout" AS ENUM ('orders', 'products', 'customers');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'approved';
ALTER TYPE "AuditAction" ADD VALUE 'rejected';
ALTER TYPE "AuditAction" ADD VALUE 'blocked';
ALTER TYPE "AuditAction" ADD VALUE 'unblocked';
ALTER TYPE "AuditAction" ADD VALUE 'invited';
ALTER TYPE "AuditAction" ADD VALUE 'settled';
ALTER TYPE "AuditAction" ADD VALUE 'received';
ALTER TYPE "AuditAction" ADD VALUE 'imported';
ALTER TYPE "AuditAction" ADD VALUE 'exported';
ALTER TYPE "AuditAction" ADD VALUE 'changedPassword';
ALTER TYPE "AuditAction" ADD VALUE 'copied';
ALTER TYPE "AuditAction" ADD VALUE 'restored';
ALTER TYPE "AuditAction" ADD VALUE 'erased';
ALTER TYPE "AuditAction" ADD VALUE 'joined';

-- AlterEnum
ALTER TYPE "MoneyStatus" ADD VALUE 'prepaid';

-- DropIndex
DROP INDEX "Product_slug_key";

-- AlterTable
-- By hand: the roles stay what they are, as text (an own role's id fits in too).
ALTER TABLE "AuditEntry" ADD COLUMN     "actorRoleName" TEXT,
ALTER COLUMN "actorRole" TYPE TEXT USING "actorRole"::text;

-- AlterTable
ALTER TABLE "AuthSession" ADD COLUMN     "device" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Cart" ADD COLUMN     "discountCode" TEXT;

-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "frontProducts" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "frontVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "imageAlt" TEXT,
ADD COLUMN     "imageHeight" INTEGER,
ADD COLUMN     "imageMediaId" TEXT,
ADD COLUMN     "imageWidth" INTEGER,
ADD COLUMN     "sizeGuideId" TEXT;

-- AlterTable
ALTER TABLE "Checkout" ADD COLUMN     "discountAmount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "discountCode" TEXT,
ADD COLUMN     "fee" INTEGER,
ADD COLUMN     "notifiedAt" TIMESTAMP(3),
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "result" "UnfinishedResult" NOT NULL DEFAULT 'open',
ADD COLUMN     "resultBy" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Colour" ADD COLUMN     "hidden" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
-- By hand: the pages there are keep their address as their id.
ALTER TABLE "ContentPage" ADD COLUMN     "id" TEXT;
UPDATE "ContentPage" SET "id" = "slug";
ALTER TABLE "ContentPage" ALTER COLUMN "id" SET NOT NULL;
ALTER TABLE "ContentPage" DROP CONSTRAINT "ContentPage_pkey",
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedBy" TEXT,
ADD COLUMN     "hidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1,
ADD CONSTRAINT "ContentPage_pkey" PRIMARY KEY ("id");

-- AlterTable
ALTER TABLE "Fit" ADD COLUMN     "hidden" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "FlashSale" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedBy" TEXT,
ADD COLUMN     "perCustomerLimit" INTEGER NOT NULL DEFAULT 2,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "assigneeId" TEXT,
ADD COLUMN     "callAt" TIMESTAMP(3),
ADD COLUMN     "customerId" TEXT,
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "deliverySaved" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "discount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "discountCode" TEXT,
ADD COLUMN     "discountId" TEXT,
ADD COLUMN     "discountReason" TEXT,
ADD COLUMN     "invoiceBin" TEXT,
ADD COLUMN     "invoiceNumber" TEXT,
ADD COLUMN     "invoicedAt" TIMESTAMP(3),
ADD COLUMN     "paid" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "refunded" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "shippedAt" TIMESTAMP(3),
ADD COLUMN     "source" "OrderSource" NOT NULL DEFAULT 'web',
ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "vatAmount" INTEGER,
ADD COLUMN     "vatPercent" DOUBLE PRECISION,
ALTER COLUMN "courier" TYPE TEXT USING "courier"::text;

-- AlterTable
-- By hand: every line there is gets a permanent id too.
ALTER TABLE "OrderLine" ADD COLUMN     "cost" INTEGER,
ADD COLUMN     "id" TEXT,
ADD COLUMN     "onSale" BOOLEAN NOT NULL DEFAULT false;
UPDATE "OrderLine" SET "id" = gen_random_uuid()::text;
ALTER TABLE "OrderLine" ALTER COLUMN "id" SET NOT NULL;

-- AlterTable
ALTER TABLE "OrderNote" ADD COLUMN     "authorId" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "cost" INTEGER,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedBy" TEXT,
ADD COLUMN     "publishAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ProductSku" ADD COLUMN     "barcode" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "ProductType" ADD COLUMN     "hidden" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Season" ADD COLUMN     "hidden" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SiteSetting" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "SizeGuide" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedBy" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1,
ALTER COLUMN "sizeSetId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SizeSet" ADD COLUMN     "hidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "name" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Staff" ADD COLUMN     "enrollUntil" TIMESTAMP(3),
ADD COLUMN     "inviteExpiresAt" TIMESTAMP(3),
ADD COLUMN     "inviteHash" TEXT,
ADD COLUMN     "lastSignInAt" TIMESTAMP(3),
ADD COLUMN     "notificationsReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "workspace" JSONB NOT NULL DEFAULT '{}',
ALTER COLUMN "role" TYPE TEXT USING "role"::text,
ALTER COLUMN "passwordHash" DROP NOT NULL;

-- DropEnum
DROP TYPE "Courier";

-- DropEnum
DROP TYPE "StaffRole";

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "orderId" TEXT NOT NULL,
    "direction" "PaymentDirection" NOT NULL,
    "method" "PayMethod" NOT NULL,
    "amount" INTEGER NOT NULL,
    "reference" TEXT,
    "by" TEXT NOT NULL,
    "note" TEXT,
    "reversalOf" TEXT,
    "payoutId" TEXT,
    "returnId" TEXT,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Courier" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "trackingLink" TEXT NOT NULL DEFAULT '',
    "feeInside" INTEGER NOT NULL DEFAULT 0,
    "feeOutside" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,

    CONSTRAINT "Courier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payout" (
    "id" TEXT NOT NULL,
    "courierId" TEXT NOT NULL,
    "paidAt" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "received" INTEGER NOT NULL,
    "expected" INTEGER NOT NULL,
    "status" "PayoutStatus" NOT NULL,
    "note" TEXT NOT NULL,
    "explanation" TEXT,
    "by" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayoutParcel" (
    "payoutId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "cash" INTEGER NOT NULL,
    "fee" INTEGER NOT NULL,

    CONSTRAINT "PayoutParcel_pkey" PRIMARY KEY ("payoutId","orderId")
);

-- CreateTable
CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepeatingExpense" (
    "id" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "nextOn" TEXT,
    "lastOn" TEXT,
    "by" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepeatingExpense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ListEntry" (
    "kind" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ListEntry_pkey" PRIMARY KEY ("kind","id")
);

-- CreateTable
CREATE TABLE "ShopList" (
    "kind" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ShopList_pkey" PRIMARY KEY ("kind")
);

-- CreateTable
CREATE TABLE "Collection" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "productIds" TEXT[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,

    CONSTRAINT "Collection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductChange" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "by" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "change" JSONB NOT NULL,
    "target" TEXT,
    "items" JSONB NOT NULL,
    "backAt" TIMESTAMP(3),

    CONSTRAINT "ProductChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MenuPart" (
    "id" TEXT NOT NULL,
    "value" JSONB,
    "previous" JSONB,
    "hasPrevious" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "MenuPart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,

    CONSTRAINT "MessageTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameFixed" BOOLEAN NOT NULL DEFAULT false,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "blockedReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerPhone" (
    "phone" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,

    CONSTRAINT "CustomerPhone_pkey" PRIMARY KEY ("phone")
);

-- CreateTable
CREATE TABLE "CustomerNote" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "authorId" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "CustomerNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BlockedPhone" (
    "hash" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlockedPhone_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "OrderCall" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "author" TEXT NOT NULL,
    "result" "CallResult" NOT NULL,
    "callAt" TIMESTAMP(3),
    "note" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "OrderCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Discount" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" "DiscountKind" NOT NULL,
    "value" INTEGER NOT NULL,
    "maxDiscount" INTEGER,
    "minSpend" INTEGER,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "usageLimit" INTEGER,
    "perPhoneLimit" INTEGER,
    "excludeSaleItems" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,

    CONSTRAINT "Discount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnCase" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" "ReturnKind" NOT NULL,
    "status" "ReturnStatus" NOT NULL DEFAULT 'open',
    "note" TEXT NOT NULL DEFAULT '',
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "refundAmount" INTEGER,
    "refundMethod" "RefundMethod",
    "refundNumber" TEXT,
    "refundStatus" "RefundStatus",
    "refundRequestedBy" TEXT,
    "refundDecidedBy" TEXT,
    "refundReference" TEXT,
    "refundPaidAt" TIMESTAMP(3),
    "exchangeOrderId" TEXT,

    CONSTRAINT "ReturnCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReturnLine" (
    "returnId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "orderLineId" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "restocked" BOOLEAN,
    "newSkuId" TEXT,

    CONSTRAINT "ReturnLine_pkey" PRIMARY KEY ("returnId","position")
);

-- CreateTable
CREATE TABLE "CustomRole" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permissions" TEXT[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,

    CONSTRAINT "CustomRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockChange" (
    "id" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "productId" TEXT NOT NULL,
    "colour" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "options" TEXT NOT NULL,
    "change" INTEGER NOT NULL,
    "left" INTEGER NOT NULL,
    "reason" "StockReason" NOT NULL,
    "by" TEXT,
    "orderId" TEXT,
    "orderNumber" TEXT,
    "note" TEXT,

    CONSTRAINT "StockChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Supplier" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Purchase" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "status" "PurchaseStatus" NOT NULL DEFAULT 'draft',
    "supplierId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "extraCost" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "pieces" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "receivedAt" TIMESTAMP(3),
    "receivedBy" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,

    CONSTRAINT "Purchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseLine" (
    "purchaseId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "colour" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "options" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "cost" INTEGER NOT NULL,

    CONSTRAINT "PurchaseLine_pkey" PRIMARY KEY ("purchaseId","position")
);

-- CreateTable
CREATE TABLE "Counter" (
    "key" TEXT NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Counter_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "targetId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "staffId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3),
    "personId" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "aboutKind" "TaskAbout",
    "aboutId" TEXT,
    "doneAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Payment_reversalOf_key" ON "Payment"("reversalOf");

-- CreateIndex
CREATE INDEX "Payment_at_idx" ON "Payment"("at");

-- CreateIndex
CREATE INDEX "Payment_orderId_idx" ON "Payment"("orderId");

-- CreateIndex
CREATE INDEX "Payment_payoutId_idx" ON "Payment"("payoutId");

-- CreateIndex
CREATE INDEX "Payout_courierId_idx" ON "Payout"("courierId");

-- CreateIndex
CREATE INDEX "Payout_paidAt_idx" ON "Payout"("paidAt");

-- CreateIndex
CREATE UNIQUE INDEX "PayoutParcel_orderId_key" ON "PayoutParcel"("orderId");

-- CreateIndex
CREATE INDEX "Expense_day_idx" ON "Expense"("day");

-- CreateIndex
CREATE INDEX "ProductChange_at_idx" ON "ProductChange"("at");

-- CreateIndex
CREATE INDEX "Customer_phone_idx" ON "Customer"("phone");

-- CreateIndex
CREATE INDEX "CustomerPhone_customerId_idx" ON "CustomerPhone"("customerId");

-- CreateIndex
CREATE INDEX "CustomerNote_customerId_idx" ON "CustomerNote"("customerId");

-- CreateIndex
CREATE INDEX "OrderCall_orderId_idx" ON "OrderCall"("orderId");

-- CreateIndex
CREATE INDEX "Discount_code_idx" ON "Discount"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnCase_number_key" ON "ReturnCase"("number");

-- CreateIndex
CREATE UNIQUE INDEX "ReturnCase_exchangeOrderId_key" ON "ReturnCase"("exchangeOrderId");

-- CreateIndex
CREATE INDEX "ReturnCase_orderId_idx" ON "ReturnCase"("orderId");

-- CreateIndex
CREATE INDEX "ReturnCase_createdAt_idx" ON "ReturnCase"("createdAt");

-- CreateIndex
CREATE INDEX "ReturnLine_orderLineId_idx" ON "ReturnLine"("orderLineId");

-- CreateIndex
CREATE INDEX "StockChange_at_idx" ON "StockChange"("at");

-- CreateIndex
CREATE INDEX "StockChange_productId_at_idx" ON "StockChange"("productId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "Purchase_number_key" ON "Purchase"("number");

-- CreateIndex
CREATE INDEX "Purchase_supplierId_idx" ON "Purchase"("supplierId");

-- CreateIndex
CREATE INDEX "Purchase_createdAt_idx" ON "Purchase"("createdAt");

-- CreateIndex
CREATE INDEX "PurchaseLine_productId_idx" ON "PurchaseLine"("productId");

-- CreateIndex
CREATE INDEX "Notification_at_idx" ON "Notification"("at");

-- CreateIndex
CREATE INDEX "Task_personId_idx" ON "Task"("personId");

-- CreateIndex
CREATE INDEX "Task_aboutKind_aboutId_idx" ON "Task"("aboutKind", "aboutId");

-- CreateIndex
CREATE INDEX "Checkout_phone_idx" ON "Checkout"("phone");

-- CreateIndex
CREATE INDEX "ContentPage_slug_idx" ON "ContentPage"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Order_invoiceNumber_key" ON "Order"("invoiceNumber");

-- CreateIndex
CREATE INDEX "Order_customerId_placedAt_idx" ON "Order"("customerId", "placedAt");

-- CreateIndex
CREATE INDEX "Order_assigneeId_idx" ON "Order"("assigneeId");

-- CreateIndex
CREATE INDEX "Order_courier_idx" ON "Order"("courier");

-- CreateIndex
CREATE INDEX "Order_callAt_idx" ON "Order"("callAt");

-- CreateIndex
CREATE INDEX "Order_discountId_idx" ON "Order"("discountId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderLine_id_key" ON "OrderLine"("id");

-- CreateIndex
CREATE INDEX "Product_slug_idx" ON "Product"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Staff_inviteHash_key" ON "Staff"("inviteHash");

-- By hand from here: what a shop that is already running needs.

-- The couriers there were, with the same ids.
INSERT INTO "Courier" ("id", "name") VALUES
    ('pathao', 'Pathao'),
    ('steadfast', 'Steadfast'),
    ('redx', 'RedX'),
    ('paperfly', 'Paperfly'),
    ('other', 'Other');

-- The three lists that were fixed values, with the same ids.
INSERT INTO "ListEntry" ("kind", "id", "name", "position") VALUES
    ('order-tags', 'gift', 'Gift', 0),
    ('order-tags', 'urgent', 'Urgent', 1),
    ('order-tags', 'vip', 'VIP', 2),
    ('order-tags', 'exchange', 'Exchange', 3),
    ('expense-kinds', 'ads', 'Ads', 0),
    ('expense-kinds', 'packing', 'Packing', 1),
    ('expense-kinds', 'photos', 'Photos', 2),
    ('expense-kinds', 'rent', 'Rent', 3),
    ('expense-kinds', 'salaries', 'Salaries', 4),
    ('expense-kinds', 'software', 'Software', 5),
    ('expense-kinds', 'travel', 'Travel', 6),
    ('expense-kinds', 'other', 'Other', 7),
    ('return-reasons', 'size', 'Wrong size', 0),
    ('return-reasons', 'damaged', 'Damaged', 1),
    ('return-reasons', 'wrong_item', 'Wrong item', 2),
    ('return-reasons', 'changed_mind', 'Changed their mind', 3);
INSERT INTO "ShopList" ("kind") VALUES
    ('colours'), ('size-sets'), ('product-types'), ('fits'), ('seasons'),
    ('order-tags'), ('expense-kinds'), ('return-reasons');
INSERT INTO "MenuPart" ("id") VALUES ('men'), ('women'), ('juniors'), ('footer');

UPDATE "SizeSet" SET "name" = CASE "id"
    WHEN 'men-tops' THEN 'Men''s tops'
    WHEN 'men-bottoms' THEN 'Men''s bottoms'
    WHEN 'women-tops' THEN 'Women''s tops'
    WHEN 'women-bottoms' THEN 'Women''s bottoms'
    WHEN 'kids' THEN 'Kids'
    WHEN 'baby' THEN 'Baby'
    ELSE "id" END;

UPDATE "Checkout" SET "phone" = "address"->>'phone' WHERE "address" IS NOT NULL;

UPDATE "Staff" s SET "lastSignInAt" = (
    SELECT MAX(a."at") FROM "AuditEntry" a
    WHERE a."actorId" = s."id" AND a."action" = 'signedIn');

UPDATE "Order" o SET
    "shippedAt" = (SELECT MAX(e."at") FROM "OrderEvent" e WHERE e."orderId" = o."id" AND e."status" = 'shipped'),
    "deliveredAt" = (SELECT MAX(e."at") FROM "OrderEvent" e WHERE e."orderId" = o."id" AND e."status" = 'delivered');

-- One customer for each phone number that ordered, with the name of the newest order.
INSERT INTO "Customer" ("id", "name", "phone", "email", "createdAt")
SELECT 'cus_' || left(replace(gen_random_uuid()::text, '-', ''), 24), n."name", n."phone", n."email", n."first"
FROM (
    SELECT DISTINCT ON (o."phone") o."phone", o."name", o."email",
        MIN(o."placedAt") OVER (PARTITION BY o."phone") AS "first"
    FROM "Order" o ORDER BY o."phone", o."placedAt" DESC
) n;
INSERT INTO "CustomerPhone" ("phone", "customerId") SELECT "phone", "id" FROM "Customer";
UPDATE "Order" o SET "customerId" = p."customerId" FROM "CustomerPhone" p WHERE p."phone" = o."phone";

-- Orders the courier already paid the shop for: that money is on record as well.
INSERT INTO "Payment" ("id", "at", "orderId", "direction", "method", "amount", "by", "note")
SELECT 'pay_' || left(replace(gen_random_uuid()::text, '-', ''), 24), COALESCE(o."deliveredAt", o."placedAt"),
    o."id", 'in', 'courier', o."total", 'System', 'Settled before payments were kept'
FROM "Order" o WHERE o."money" = 'settled';
UPDATE "Order" SET "paid" = "total" WHERE "money" = 'settled';

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "Payout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "Courier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayoutParcel" ADD CONSTRAINT "PayoutParcel_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "Payout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayoutParcel" ADD CONSTRAINT "PayoutParcel_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_sizeGuideId_fkey" FOREIGN KEY ("sizeGuideId") REFERENCES "SizeGuide"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPhone" ADD CONSTRAINT "CustomerPhone_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerNote" ADD CONSTRAINT "CustomerNote_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_courier_fkey" FOREIGN KEY ("courier") REFERENCES "Courier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "Staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_discountId_fkey" FOREIGN KEY ("discountId") REFERENCES "Discount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderCall" ADD CONSTRAINT "OrderCall_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnCase" ADD CONSTRAINT "ReturnCase_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnCase" ADD CONSTRAINT "ReturnCase_exchangeOrderId_fkey" FOREIGN KEY ("exchangeOrderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "ReturnCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReturnLine" ADD CONSTRAINT "ReturnLine_orderLineId_fkey" FOREIGN KEY ("orderLineId") REFERENCES "OrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseLine" ADD CONSTRAINT "PurchaseLine_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "Purchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A discount comes off the items.
ALTER TABLE "Order" DROP CONSTRAINT "Order_total_adds_up";
ALTER TABLE "Order" ADD CONSTRAINT "Order_total_adds_up" CHECK ("total" = "subtotal" - "discount" + "deliveryFee");
