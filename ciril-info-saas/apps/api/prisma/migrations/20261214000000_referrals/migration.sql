-- Referrals: a link per organisation, and account credit for the referrer.

ALTER TYPE "PaymentProvider" ADD VALUE IF NOT EXISTS 'CREDIT';

CREATE TYPE "ReferralStatus" AS ENUM ('PENDING', 'EARNED', 'CANCELLED');

ALTER TABLE "tenants" ADD COLUMN "referral_code" VARCHAR(16);
CREATE UNIQUE INDEX "tenants_referral_code_key" ON "tenants"("referral_code");

CREATE TABLE "referrals" (
    "id" UUID NOT NULL,
    "referrer_tenant_id" UUID NOT NULL,
    "referred_tenant_id" UUID NOT NULL,
    "status" "ReferralStatus" NOT NULL DEFAULT 'PENDING',
    "invoice_id" UUID,
    "credit_amount" DECIMAL(14,2),
    "currency" CHAR(3),
    "earned_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" VARCHAR(255),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "referrals_referred_tenant_id_key" ON "referrals"("referred_tenant_id");
CREATE INDEX "referrals_referrer_tenant_id_status_idx" ON "referrals"("referrer_tenant_id", "status");
CREATE INDEX "referrals_status_idx" ON "referrals"("status");

ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referrer_tenant_id_fkey" FOREIGN KEY ("referrer_tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referred_tenant_id_fkey" FOREIGN KEY ("referred_tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "referrals" ADD CONSTRAINT "referrals_not_self" CHECK (referrer_tenant_id <> referred_tenant_id);
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_earned_has_credit" CHECK (status <> 'EARNED' OR (credit_amount > 0 AND currency IS NOT NULL));

-- A referrer's credit is their data: the customer database role sees only rows it earned.
ALTER TABLE "referrals" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "referrals"
  USING (referrer_tenant_id = app_current_tenant())
  WITH CHECK (referrer_tenant_id = app_current_tenant());

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cirilinfo_platform') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON referrals TO cirilinfo_platform;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cirilinfo_app') THEN
    GRANT SELECT ON referrals TO cirilinfo_app;
  END IF;
END $$;
