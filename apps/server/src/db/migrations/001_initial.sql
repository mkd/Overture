CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  preferred_session_minutes SMALLINT NOT NULL DEFAULT 10 CHECK (preferred_session_minutes IN (5, 10, 15)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS oauth_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('apple', 'google')),
  provider_user_id TEXT NOT NULL,
  provider_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS idx_oauth_identities_user_id
  ON oauth_identities (user_id);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_active
  ON refresh_tokens (user_id, revoked_at);

CREATE TABLE IF NOT EXISTS repertoires (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('white', 'black')),
  start_fen TEXT NOT NULL DEFAULT 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_repertoires_user_updated
  ON repertoires (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS repertoire_chapters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  repertoire_id UUID NOT NULL REFERENCES repertoires(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  entry_fen TEXT NOT NULL,
  entry_ply INTEGER NOT NULL DEFAULT 0 CHECK (entry_ply >= 0),
  entry_moves_uci JSONB NOT NULL DEFAULT '[]'::jsonb,
  entry_pgn TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_repertoire_chapters_rep_sort
  ON repertoire_chapters (repertoire_id, sort_order, created_at);

CREATE TABLE IF NOT EXISTS repertoire_moves (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  repertoire_id UUID NOT NULL REFERENCES repertoires(id) ON DELETE CASCADE,
  from_fen TEXT NOT NULL,
  uci TEXT NOT NULL,
  san TEXT NOT NULL,
  to_fen TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  comment TEXT,
  nags INTEGER[] NOT NULL DEFAULT '{}',
  arrows_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (repertoire_id, from_fen, uci)
);

CREATE INDEX IF NOT EXISTS idx_repertoire_moves_rep_from
  ON repertoire_moves (repertoire_id, from_fen);

CREATE INDEX IF NOT EXISTS idx_repertoire_moves_rep_to
  ON repertoire_moves (repertoire_id, to_fen);

CREATE TABLE IF NOT EXISTS srs_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repertoire_id UUID NOT NULL REFERENCES repertoires(id) ON DELETE CASCADE,
  from_fen TEXT NOT NULL,
  uci TEXT NOT NULL,
  stability DOUBLE PRECISION NOT NULL DEFAULT 0,
  difficulty DOUBLE PRECISION NOT NULL DEFAULT 0,
  elapsed_days DOUBLE PRECISION NOT NULL DEFAULT 0,
  scheduled_days DOUBLE PRECISION NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  learning_steps INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'learning', 'review', 'relearning')),
  due_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, repertoire_id, from_fen, uci)
);

CREATE INDEX IF NOT EXISTS idx_srs_cards_user_rep_due
  ON srs_cards (user_id, repertoire_id, due_at);

CREATE TABLE IF NOT EXISTS review_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id UUID NOT NULL REFERENCES srs_cards(id) ON DELETE CASCADE,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 4),
  elapsed_ms INTEGER NOT NULL DEFAULT 0 CHECK (elapsed_ms >= 0),
  chain_length SMALLINT NOT NULL DEFAULT 1 CHECK (chain_length BETWEEN 1 AND 3),
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_review_logs_user_reviewed_at
  ON review_logs (user_id, reviewed_at DESC);

CREATE INDEX IF NOT EXISTS idx_review_logs_card_reviewed_at
  ON review_logs (card_id, reviewed_at DESC);

CREATE TABLE IF NOT EXISTS entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tier TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'pro')),
  source TEXT NOT NULL CHECK (source IN ('stripe', 'apple', 'admin')),
  status TEXT NOT NULL CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'expired')),
  current_period_end TIMESTAMPTZ,
  external_customer_id TEXT,
  external_subscription_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, source)
);

CREATE INDEX IF NOT EXISTS idx_entitlements_ext_customer
  ON entitlements (external_customer_id)
  WHERE external_customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_entitlements_ext_sub
  ON entitlements (external_subscription_id)
  WHERE external_subscription_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS credit_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  external_tx_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_credit_ledger_user_created
  ON credit_ledger (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS analysis_cache (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_fen TEXT NOT NULL,
  depth SMALLINT NOT NULL,
  multipv SMALLINT NOT NULL,
  engine_version TEXT NOT NULL,
  lines_json JSONB NOT NULL,
  wdl_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (canonical_fen, depth, multipv, engine_version)
);

CREATE INDEX IF NOT EXISTS idx_analysis_cache_lookup
  ON analysis_cache (canonical_fen, engine_version, depth DESC, multipv DESC);

CREATE TABLE IF NOT EXISTS daily_analysis_usage (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL,
  quick_uncached_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, usage_date)
);
