-- CreateEnum
CREATE TYPE "ReconciliationReason" AS ENUM ('ORDER_EXPIRED', 'ORDER_CANCELLED', 'STOCK_RESERVATION_RELEASED', 'COUPON_LIMIT_REACHED', 'STOCK_DEDUCTION_FAILED');

-- AlterEnum
ALTER TYPE "PaymentStatus" ADD VALUE 'RECONCILIATION_REQUIRED';

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "reconciledAt" TIMESTAMP(3),
ADD COLUMN     "reconciliationNotes" TEXT,
ADD COLUMN     "reconciliationReason" "ReconciliationReason";
