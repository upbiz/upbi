ALTER TABLE cloud_billing_plans ALTER COLUMN monthly_cents DROP NOT NULL;
ALTER TABLE cloud_billing_plans ALTER COLUMN included_credits DROP NOT NULL;
ALTER TABLE cloud_billing_plans ADD CONSTRAINT cloud_billing_plan_kind CHECK (
  (id='scale' AND monthly_cents IS NULL AND included_credits IS NULL AND stripe_price_id IS NULL)
  OR (id<>'scale' AND monthly_cents IS NOT NULL AND included_credits IS NOT NULL)
);
UPDATE cloud_billing_plans SET monthly_cents=2000 WHERE id='starter';
UPDATE cloud_billing_plans SET monthly_cents=10000 WHERE id='growth';
INSERT INTO cloud_billing_plans(id,label) VALUES ('scale','Scale');
