CREATE TABLE "restaurant_audit_notices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "owner_id" UUID NOT NULL,
  "restaurant_id" UUID,
  "restaurant_name" VARCHAR(150) NOT NULL,
  "decision" VARCHAR(30) NOT NULL,
  "reason" TEXT NOT NULL,
  "missing_items" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "restaurant_audit_notices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "restaurant_audit_notices_decision_check"
    CHECK ("decision" IN ('approved', 'changes_requested', 'rejected')),
  CONSTRAINT "restaurant_audit_notices_owner_id_fkey"
    FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "restaurant_audit_notices_restaurant_id_fkey"
    FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "restaurant_audit_notices_owner_id_created_at_idx"
  ON "restaurant_audit_notices"("owner_id", "created_at");
