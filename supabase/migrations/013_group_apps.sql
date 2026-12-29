-- 013: group apps. Publish a workspace's web page as an app people use together.
-- Run after 012. Safe to run more than once.
-- All three tables are read and written only by the server (RLS on, no policies): people who use
-- an app are not workspace members, so the server decides what each of them may see and change.

-- ---------- The published app: a copy of the files, so editing never breaks what people are using ----------
CREATE TABLE IF NOT EXISTS apps (
  workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  token TEXT UNIQUE, -- the link; NULL while the app is turned off (its data is kept)
  entry TEXT NOT NULL, -- path of the HTML page
  files JSONB NOT NULL, -- { "/index.html": "…", "/style.css": "…" }
  published_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE apps ENABLE ROW LEVEL SECURITY;

-- ---------- Who uses it, and when they last did ----------
CREATE TABLE IF NOT EXISTS app_users (
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, user_id)
);
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;

-- ---------- The app's shared data ----------
-- version goes up by one on every change, so two people editing one record can't overwrite each other
CREATE TABLE IF NOT EXISTS app_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  collection TEXT NOT NULL CHECK (collection ~ '^[a-z][a-z0-9_-]{0,39}$'),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  version INTEGER NOT NULL DEFAULT 1,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_records_workspace ON app_records(workspace_id, created_at, id);
ALTER TABLE app_records ENABLE ROW LEVEL SECURITY;
