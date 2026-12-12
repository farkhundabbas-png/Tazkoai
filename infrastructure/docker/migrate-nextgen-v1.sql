-- TAZKO Next-Gen Additive Database Migration (Versioned, Idempotent, Zero Data Loss)
-- Adds partial unique indexes & integrity constraints not expressible in Prisma DSL alone.
-- Safe to run repeatedly on existing databases and in CI after `prisma db push`.

-- 1. Enforce at most ONE active CLOSED daily cash settlement per workspace per local date
CREATE UNIQUE INDEX IF NOT EXISTS "daily_cash_settlement_closed_uniq"
  ON "DailyCashSettlement" ("workspaceId", "settlementDate")
  WHERE "status" = 'CLOSED';

-- 2. Enforce idempotent customer public-link order submission per workspace
CREATE UNIQUE INDEX IF NOT EXISTS "order_customer_link_idempotency_uniq"
  ON "Order" ("workspaceId", "customerLinkIdempotencyKey")
  WHERE "customerLinkIdempotencyKey" IS NOT NULL;

-- 3. Enforce unique active supplier invoice numbers per workspace + supplier
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_invoice_number_active_uniq"
  ON "SupplierLedgerEntry" ("workspaceId", "supplierId", "invoiceNumber")
  WHERE "entryType" = 'INVOICE' AND "status" = 'POSTED' AND "invoiceNumber" IS NOT NULL;
