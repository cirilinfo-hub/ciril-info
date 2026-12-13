-- "Continue with Google": the customer's Google account id, so the next sign-in finds them even if their address changes.
ALTER TABLE "users" ADD COLUMN "google_sub" VARCHAR(64);
CREATE UNIQUE INDEX "users_google_sub_key" ON "users"("google_sub");
