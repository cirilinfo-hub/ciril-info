-- Cards saved at Stripe, alongside the main provider.

-- Stripe's customer record, kept apart from the main provider's.
ALTER TABLE "customer_accounts" ADD COLUMN "stripe_customer_id" VARCHAR(120);

-- No limit (NULL) for a card outside India: the automatic-payment limit is a rupee amount.
ALTER TABLE "saved_cards" ALTER COLUMN "max_amount" DROP NOT NULL;
