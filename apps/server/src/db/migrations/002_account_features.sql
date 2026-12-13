ALTER TABLE users
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS avatar_data BYTEA,
  ADD COLUMN IF NOT EXISTS avatar_mime TEXT,
  ADD COLUMN IF NOT EXISTS theme_pref TEXT NOT NULL DEFAULT 'dark' CHECK (theme_pref IN ('dark', 'light', 'system')),
  ADD COLUMN IF NOT EXISTS board_preset TEXT NOT NULL DEFAULT 'walnut' CHECK (board_preset IN ('walnut', 'slate', 'olive'));

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_created
  ON password_reset_tokens (user_id, created_at DESC);

UPDATE users
SET role = 'admin', updated_at = NOW()
WHERE LOWER(email) = 'claudiomkd@gmail.com' AND role <> 'admin';
