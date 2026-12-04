-- Selling outside India: a customer's country (decides currency, address format and tax) and their foreign tax ID.
-- Existing customers stay India / INR.

-- AlterTable
ALTER TABLE "customer_accounts" ADD COLUMN     "country" CHAR(2) NOT NULL DEFAULT 'IN',
ADD COLUMN     "tax_id" VARCHAR(32);

-- CreateIndex
CREATE INDEX "pricing_versions_plan_id_currency_billing_cycle_idx" ON "pricing_versions"("plan_id", "currency", "billing_cycle");


ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_country_supported" CHECK (country IN ('IN', 'US', 'CA', 'AU'));
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_currency_matches" CHECK (
  (country = 'IN' AND currency = 'INR') OR (country = 'US' AND currency = 'USD') OR (country = 'CA' AND currency = 'CAD') OR (country = 'AU' AND currency = 'AUD'));
ALTER TABLE "pricing_versions" ADD CONSTRAINT "pricing_versions_currency_supported" CHECK (currency IN ('INR', 'USD', 'CAD', 'AUD'));
