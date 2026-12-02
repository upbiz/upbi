CREATE TABLE cloud_billing_plans (
  id text PRIMARY KEY, label text NOT NULL, monthly_cents integer NOT NULL CHECK (monthly_cents > 0),
  included_credits integer NOT NULL CHECK (included_credits > 0), stripe_price_id text UNIQUE,
  enabled boolean NOT NULL DEFAULT true
);
INSERT INTO cloud_billing_plans(id,label,monthly_cents,included_credits) VALUES
  ('starter','Starter',1900,300), ('growth','Growth',5900,1500);

CREATE TABLE cloud_billing_periods (
  brain text NOT NULL REFERENCES website_brains, period_start timestamptz NOT NULL, period_end timestamptz NOT NULL,
  plan text NOT NULL REFERENCES cloud_billing_plans, allowance integer NOT NULL CHECK (allowance > 0),
  spent integer NOT NULL DEFAULT 0 CHECK (spent BETWEEN 0 AND allowance),
  stripe_subscription text NOT NULL, stripe_customer text NOT NULL, invoice_id text UNIQUE NOT NULL,
  PRIMARY KEY(brain,period_start), CHECK (period_end > period_start)
);
CREATE TABLE cloud_model_settings (
  provider text PRIMARY KEY CHECK (provider IN ('gemini','openai','anthropic')), model text NOT NULL DEFAULT '',
  credits integer NOT NULL DEFAULT 1 CHECK (credits BETWEEN 1 AND 100), active boolean NOT NULL DEFAULT false,
  CHECK (NOT active OR length(model)>0)
);
INSERT INTO cloud_model_settings(provider,credits) VALUES ('gemini',1),('openai',1),('anthropic',2);
CREATE UNIQUE INDEX cloud_one_active_model ON cloud_model_settings(active) WHERE active;

CREATE TABLE cloud_scan_runs (
  brain text NOT NULL REFERENCES website_brains, run_id text NOT NULL, free boolean NOT NULL,
  trial_actor text, page_limit integer CHECK(page_limit>0),
  PRIMARY KEY(brain,run_id)
);
CREATE UNIQUE INDEX cloud_one_free_scan ON cloud_scan_runs(brain) WHERE free;
CREATE TABLE cloud_credit_usage (
  brain text NOT NULL REFERENCES website_brains, run_id text NOT NULL, work_key text NOT NULL,
  provider text REFERENCES cloud_model_settings, model text, state text NOT NULL CHECK(state IN ('reserved','complete','failed')),
  credits integer NOT NULL CHECK(credits>=0), period_start timestamptz, provider_usage jsonb, failure text,
  request_id text, recorded_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(brain,run_id,work_key),
  FOREIGN KEY(brain,period_start) REFERENCES cloud_billing_periods(brain,period_start)
);
