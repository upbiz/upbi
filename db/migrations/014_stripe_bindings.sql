-- Pin the agreement before sending a request to Stripe. Its identity is also the remote idempotency key.
CREATE TABLE cloud_stripe_checkouts (
  id text PRIMARY KEY, brain text NOT NULL REFERENCES website_brains,
  actor text NOT NULL, plan text NOT NULL REFERENCES cloud_billing_plans,
  label text NOT NULL, stripe_price text NOT NULL,
  monthly_cents integer NOT NULL CHECK (monthly_cents > 0),
  allowance integer NOT NULL CHECK (allowance > 0), return_url text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','linked','expired','ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (date_trunc('second', now()) + interval '2 hours'),
  prior_customer text, stripe_session text UNIQUE, stripe_customer text, stripe_subscription text UNIQUE,
  CHECK (state <> 'linked' OR (stripe_session IS NOT NULL AND stripe_subscription IS NOT NULL AND stripe_customer IS NOT NULL))
);
CREATE UNIQUE INDEX cloud_stripe_one_subscription ON cloud_stripe_checkouts(brain)
  WHERE state IN ('pending','linked');
CREATE INDEX cloud_stripe_brain_history ON cloud_stripe_checkouts(brain,created_at DESC);

CREATE TABLE cloud_stripe_portal (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  configuration text NOT NULL
);
