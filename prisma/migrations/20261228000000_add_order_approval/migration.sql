CREATE TYPE "OrderApprovalStatus" AS ENUM (
    'PENDING', 'APPROVED', 'PARTIALLY_APPROVED', 'REJECTED', 'REVISION_REQUESTED'
);

ALTER TABLE "Order" ADD COLUMN "activeApprovalVersion" INTEGER;

CREATE TABLE "OrderApproval" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "OrderApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "items" JSONB NOT NULL,
    "selectedIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "quotedTotal" DECIMAL(12,2) NOT NULL,
    "approvedTotal" DECIMAL(12,2),
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "processedAt" TIMESTAMP(3),
    "customerNote" TEXT,
    "issuedBy" TEXT NOT NULL,
    "deliveryAttempt" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrderApproval_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrderApproval_orderId_fkey" FOREIGN KEY ("orderId")
        REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "OrderApproval_tokenHash_key" ON "OrderApproval"("tokenHash");
CREATE UNIQUE INDEX "OrderApproval_orderId_version_key" ON "OrderApproval"("orderId", "version");
