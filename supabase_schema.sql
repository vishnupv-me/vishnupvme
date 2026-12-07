-- Run this SQL once in your free Supabase SQL Editor (https://supabase.com)
-- Enables permanent cross-device storage for /me Admin CMS, PulsePay accounts, and Contact Inbox!

CREATE TABLE IF NOT EXISTS site_config (
  id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pulsepay_users (
  username TEXT PRIMARY KEY,
  salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pulsepay_expenses (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL REFERENCES pulsepay_users(username) ON DELETE CASCADE,
  title TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  category TEXT DEFAULT 'Other',
  date TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pulsepay_expenses_user ON pulsepay_expenses(username, created_at DESC);

CREATE TABLE IF NOT EXISTS contact_messages (
  id TEXT PRIMARY KEY,
  inquiry_type TEXT,
  timeline TEXT,
  scope TEXT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT,
  message TEXT NOT NULL,
  date TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS game_scores (
  id BIGSERIAL PRIMARY KEY,
  game TEXT NOT NULL,
  player TEXT DEFAULT 'Player',
  score INTEGER NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
