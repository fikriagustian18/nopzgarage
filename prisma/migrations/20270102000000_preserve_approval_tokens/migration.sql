-- CreateTable
CREATE TABLE "OrderApprovalToken" (
    "tokenHash" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderApprovalToken_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateIndex
CREATE INDEX "OrderApprovalToken_approvalId_expiresAt_idx" ON "OrderApprovalToken"("approvalId", "expiresAt");

-- AddForeignKey
ALTER TABLE "OrderApprovalToken" ADD CONSTRAINT "OrderApprovalToken_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "OrderApproval"("id") ON DELETE CASCADE ON UPDATE CASCADE;
