-- 014: tools for the people who run a group app: reminders, versions, removing people, reports, copies.
-- Also lets people delete their own chat messages.
-- Run after 013 and BEFORE deploying the code that uses it. Safe to run more than once.

-- ---------- Reminders ----------
-- A record in an "admin-…" collection can carry { remind: { at, text, to, field, first } }. The
-- server copies the time here so it can find what's due without reading every record.
ALTER TABLE app_records ADD COLUMN IF NOT EXISTS remind_at TIMESTAMPTZ;
ALTER TABLE app_records ADD COLUMN IF NOT EXISTS reminded SMALLINT NOT NULL DEFAULT 0; -- 1: a day before, 2: an hour before
CREATE INDEX IF NOT EXISTS idx_app_records_remind ON app_records(remind_at) WHERE remind_at IS NOT NULL AND reminded < 2;

-- ---------- People ----------
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS blocked BOOLEAN NOT NULL DEFAULT FALSE; -- removed by an admin; can't rejoin
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS muted BOOLEAN NOT NULL DEFAULT FALSE; -- wants no notifications from this app
CREATE INDEX IF NOT EXISTS idx_app_users_user ON app_users(user_id, last_used_at DESC);

-- ---------- Versions: what was published before, so a bad update can be undone ----------
CREATE TABLE IF NOT EXISTS app_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entry TEXT NOT NULL,
  files JSONB NOT NULL,
  note TEXT CHECK (length(note) <= 200),
  published_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_versions_workspace ON app_versions(workspace_id, published_at DESC);
ALTER TABLE app_versions ENABLE ROW LEVEL SECURITY; -- server only, like the other app tables

ALTER TABLE apps ADD COLUMN IF NOT EXISTS version_id UUID REFERENCES app_versions(id) ON DELETE SET NULL; -- the one that's live
ALTER TABLE apps ADD COLUMN IF NOT EXISTS copyable BOOLEAN NOT NULL DEFAULT FALSE; -- others may start their own copy, without the data
ALTER TABLE apps ADD COLUMN IF NOT EXISTS suspended BOOLEAN NOT NULL DEFAULT FALSE; -- taken down by whoever runs DevSync; can't be published again

-- ---------- Reports from people who use an app ----------
CREATE TABLE IF NOT EXISTS app_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE app_reports ENABLE ROW LEVEL SECURITY; -- server only: read them in the Supabase dashboard

-- ---------- Chat: take back your own message ----------
DROP POLICY IF EXISTS "Delete own messages" ON messages;
CREATE POLICY "Delete own messages" ON messages FOR DELETE TO authenticated USING (user_id = auth.uid());
