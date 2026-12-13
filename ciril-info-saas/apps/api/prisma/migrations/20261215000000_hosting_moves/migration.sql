-- Moving a hosting account to another server. Staff only: customers have no access.

CREATE TYPE "HostingMoveStatus" AS ENUM ('CREATING', 'COPYING', 'COMPLETED', 'CANCELLED');

CREATE TABLE "hosting_moves" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "hosting_account_id" UUID NOT NULL,
    "from_server_id" UUID NOT NULL,
    "to_server_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "status" "HostingMoveStatus" NOT NULL DEFAULT 'CREATING',
    "old_username" VARCHAR(32) NOT NULL,
    "new_username" VARCHAR(32) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "hosting_moves_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hosting_moves_hosting_account_id_created_at_idx" ON "hosting_moves"("hosting_account_id", "created_at");
CREATE INDEX "hosting_moves_to_server_id_status_idx" ON "hosting_moves"("to_server_id", "status");
-- One unfinished move per account.
CREATE UNIQUE INDEX "hosting_moves_one_live_per_account" ON "hosting_moves"("hosting_account_id") WHERE status IN ('CREATING', 'COPYING');

ALTER TABLE "hosting_moves" ADD CONSTRAINT "hosting_moves_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hosting_moves" ADD CONSTRAINT "hosting_moves_hosting_account_id_fkey" FOREIGN KEY ("hosting_account_id") REFERENCES "hosting_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hosting_moves" ADD CONSTRAINT "hosting_moves_from_server_id_fkey" FOREIGN KEY ("from_server_id") REFERENCES "hosting_servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hosting_moves" ADD CONSTRAINT "hosting_moves_to_server_id_fkey" FOREIGN KEY ("to_server_id") REFERENCES "hosting_servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row level security with no policy for the app role: only the platform role (which bypasses it) reaches the rows.
ALTER TABLE "hosting_moves" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hosting_moves" FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cirilinfo_platform') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON hosting_moves TO cirilinfo_platform;
  END IF;
END $$;
