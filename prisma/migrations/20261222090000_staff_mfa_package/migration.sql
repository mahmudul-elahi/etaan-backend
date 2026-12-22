-- Staff authenticators move to @nestjs/authentication's MfaService (its own encryption format),
-- so the old secrets can't be carried over: staff set up their app again (npm run staff -- reset).

-- AlterTable
ALTER TABLE "Staff" DROP COLUMN "lastTotpStep",
DROP COLUMN "totpSecret";

-- CreateTable
CREATE TABLE "MfaAuthenticator" (
    "userId" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "confirmed" BOOLEAN NOT NULL DEFAULT false,
    "pendingSecret" TEXT,
    "lastUsedStep" INTEGER,

    CONSTRAINT "MfaAuthenticator_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "MfaRecoveryCode" (
    "userId" TEXT NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "MfaRecoveryCode_pkey" PRIMARY KEY ("userId","hash")
);

-- CreateTable
CREATE TABLE "MfaFailure" (
    "id" BIGSERIAL NOT NULL,
    "userId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MfaFailure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MfaFailure_userId_at_idx" ON "MfaFailure"("userId", "at");

