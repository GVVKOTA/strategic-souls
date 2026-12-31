-- Phase 3: Additive Profile Identity, Desk Hooks, Founding Souls (#0001-#1000) & SEBI-Safe Portfolio Showcase
-- Strictly additive migration (0029); preserves 0000-0028 intact with safe defaults.

CREATE TABLE IF NOT EXISTS phase3_profile_identity (
  subject TEXT PRIMARY KEY,
  avatar_mode TEXT NOT NULL DEFAULT 'PRESET',
  avatar_monogram TEXT NOT NULL DEFAULT '',
  accent_tint TEXT NOT NULL DEFAULT 'EMERALD',
  desk_status_text TEXT NOT NULL DEFAULT '',
  desk_status_updated_at TEXT,
  on_my_desk_json TEXT NOT NULL DEFAULT '[]',
  on_my_desk_updated_at TEXT,
  portfolio_showcase_mode TEXT NOT NULL DEFAULT 'PRIVATE',
  show_soul_print_dna INTEGER NOT NULL DEFAULT 1,
  pinned_soul_id TEXT,
  handle_changed_at TEXT,
  founding_soul_number INTEGER UNIQUE,
  holding_notes_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS phase3_founding_souls (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  subject TEXT NOT NULL UNIQUE,
  assigned_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_phase3_profile_founding
  ON phase3_profile_identity(founding_soul_number);

CREATE INDEX IF NOT EXISTS idx_phase3_profile_showcase_mode
  ON phase3_profile_identity(portfolio_showcase_mode);
