DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'users'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%theme_pref%'
        OR pg_get_constraintdef(oid) ILIKE '%board_preset%'
      )
  LOOP
    EXECUTE format('ALTER TABLE users DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS piece_style TEXT NOT NULL DEFAULT 'classic';

ALTER TABLE users
  ADD CONSTRAINT users_theme_pref_check
    CHECK (theme_pref IN ('dark', 'midnight', 'forest', 'espresso', 'light', 'nordic', 'system')),
  ADD CONSTRAINT users_board_preset_check
    CHECK (board_preset IN ('walnut', 'slate', 'olive', 'tournament', 'midnight', 'mahogany', 'marble')),
  ADD CONSTRAINT users_piece_style_check
    CHECK (piece_style IN ('classic', 'neo', 'merida', 'mono'));
