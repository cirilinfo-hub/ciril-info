-- Enquiry follow-up (assignee, next follow-up date, staff notes, the customer it became) and quotes for custom work.
-- A quote's recurring lines become subscription items without a catalogue plan, so plan_id/pricing_version_id are optional.

-- CreateEnum
CREATE TYPE "QuoteStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED');

-- AlterTable
ALTER TABLE "contact_inquiries" ADD COLUMN     "assigned_to_id" UUID,
ADD COLUMN     "follow_up_notified_at" TIMESTAMPTZ(3),
ADD COLUMN     "next_follow_up_at" TIMESTAMPTZ(3),
ADD COLUMN     "tenant_id" UUID;

-- AlterTable
ALTER TABLE "subscription_items" ALTER COLUMN "plan_id" DROP NOT NULL,
ALTER COLUMN "pricing_version_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "inquiry_notes" (
    "id" UUID NOT NULL,
    "inquiry_id" UUID NOT NULL,
    "author_id" UUID,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inquiry_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "inquiry_id" UUID,
    "number" VARCHAR(32) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "notes" TEXT,
    "status" "QuoteStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "billing_cycle" "BillingCycle",
    "valid_until" TIMESTAMPTZ(3) NOT NULL,
    "created_by_id" UUID,
    "sent_at" TIMESTAMPTZ(3),
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "decline_reason" VARCHAR(500),
    "invoice_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quote_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "quote_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "description" VARCHAR(255) NOT NULL,
    "sac_code" VARCHAR(8),
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(14,2) NOT NULL,
    "recurring" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "quote_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inquiry_notes_inquiry_id_created_at_idx" ON "inquiry_notes"("inquiry_id", "created_at");

-- CreateIndex
CREATE INDEX "inquiry_notes_author_id_idx" ON "inquiry_notes"("author_id");

-- CreateIndex
CREATE INDEX "quotes_tenant_id_status_idx" ON "quotes"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "quotes_status_valid_until_idx" ON "quotes"("status", "valid_until");

-- CreateIndex
CREATE INDEX "quotes_inquiry_id_idx" ON "quotes"("inquiry_id");

-- CreateIndex
CREATE INDEX "quotes_created_by_id_idx" ON "quotes"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "quotes_number_key" ON "quotes"("number");

-- CreateIndex
CREATE UNIQUE INDEX "quotes_invoice_id_key" ON "quotes"("invoice_id");

-- CreateIndex
CREATE INDEX "quote_items_tenant_id_idx" ON "quote_items"("tenant_id");

-- CreateIndex
CREATE INDEX "quote_items_quote_id_position_idx" ON "quote_items"("quote_id", "position");

-- CreateIndex
CREATE INDEX "contact_inquiries_assigned_to_id_idx" ON "contact_inquiries"("assigned_to_id");

-- CreateIndex
CREATE INDEX "contact_inquiries_next_follow_up_at_idx" ON "contact_inquiries"("next_follow_up_at");

-- CreateIndex
CREATE INDEX "contact_inquiries_tenant_id_idx" ON "contact_inquiries"("tenant_id");

-- AddForeignKey
ALTER TABLE "contact_inquiries" ADD CONSTRAINT "contact_inquiries_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_inquiries" ADD CONSTRAINT "contact_inquiries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_notes" ADD CONSTRAINT "inquiry_notes_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "contact_inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_notes" ADD CONSTRAINT "inquiry_notes_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "contact_inquiries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Data rules the app relies on.
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_quantity_positive" CHECK (quantity > 0);
ALTER TABLE "quote_items" ADD CONSTRAINT "quote_items_price_not_negative" CHECK (unit_price >= 0);
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_cycle_recurring" CHECK (billing_cycle IS NULL OR billing_cycle <> 'ONE_TIME');
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_accepted_has_invoice" CHECK (status <> 'ACCEPTED' OR invoice_id IS NOT NULL);
-- A catalogue item always has both its plan and its price version; a quote item has neither.
ALTER TABLE "subscription_items" ADD CONSTRAINT "subscription_items_plan_pair" CHECK ((plan_id IS NULL) = (pricing_version_id IS NULL));

-- Quotes are customer data: tenant isolation like invoices.
ALTER TABLE "quotes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "quotes"
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
ALTER TABLE "quote_items" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "quote_items"
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cirilinfo_platform') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON quotes, quote_items, inquiry_notes TO cirilinfo_platform;
  END IF;
  -- Customers read their quotes and accept or decline them. Enquiries and staff notes stay staff-only.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cirilinfo_app') THEN
    GRANT SELECT, UPDATE ON quotes TO cirilinfo_app;
    GRANT SELECT ON quote_items TO cirilinfo_app;
  END IF;
END $$;
