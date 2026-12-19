-- Which guided tours a person has finished or skipped ("customer", "admin").
ALTER TABLE "users" ADD COLUMN "tours_seen" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Everyone who already has an account has found their way around: only accounts made from now on are shown the tour.
UPDATE "users" SET "tours_seen" = ARRAY['customer', 'admin'];
