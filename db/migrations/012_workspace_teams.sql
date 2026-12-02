-- Public website contributors and invited account members use one membership check.
ALTER TABLE website_members DROP CONSTRAINT website_members_role_check;
ALTER TABLE website_members ADD COLUMN member_user_id text REFERENCES "user"(id) ON DELETE CASCADE;
ALTER TABLE website_members ADD CHECK (role IN ('owner','contributor','editor','viewer'));
ALTER TABLE website_members ADD CHECK (role NOT IN ('editor','viewer') OR member_user_id IS NOT NULL);
CREATE UNIQUE INDEX website_member_account ON website_members(brain, member_user_id)
  WHERE member_user_id IS NOT NULL;

CREATE TABLE workspace_invitations (
  id text PRIMARY KEY,
  brain text NOT NULL REFERENCES website_brains(brain),
  email text NOT NULL CHECK (email = lower(btrim(email))),
  role text NOT NULL CHECK (role IN ('editor','viewer')),
  token_hash text NOT NULL UNIQUE,
  invited_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);
CREATE UNIQUE INDEX workspace_open_invitation ON workspace_invitations(brain,email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
