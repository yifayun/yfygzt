/** Ordered schema migrations. Append only; never edit a shipped migration. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS team (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    charter TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    avatar TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin'
  );

  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    avatar TEXT NOT NULL DEFAULT '🤖',
    color TEXT NOT NULL DEFAULT '#34D3B4',
    runtime TEXT NOT NULL DEFAULT 'mock',
    provider_id TEXT,
    model TEXT,
    thinking TEXT NOT NULL DEFAULT 'medium',
    permissions TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agent_memories (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    content TEXT NOT NULL,
    source TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    model TEXT NOT NULL,
    api_key_cipher TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS machines (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    host TEXT,
    port INTEGER,
    "user" TEXT,
    auth_kind TEXT,
    secret_cipher TEXT,
    key_path TEXT,
    passphrase_cipher TEXT,
    work_root TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unknown',
    status_detail TEXT,
    last_seen INTEGER,
    capabilities TEXT NOT NULL DEFAULT '{}',
    concurrency INTEGER NOT NULL DEFAULT 3,
    fingerprint TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ssh_known_hosts (
    machine_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    algorithm TEXT NOT NULL,
    trusted_at INTEGER NOT NULL,
    PRIMARY KEY (machine_id, fingerprint)
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT '📁',
    machine_id TEXT NOT NULL,
    repo_path TEXT NOT NULL,
    remote_url TEXT,
    base_branch TEXT NOT NULL DEFAULT 'main',
    merge_strategy TEXT NOT NULL DEFAULT 'merge',
    delete_branch_on_done INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#6EA8FE'
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    title TEXT NOT NULL,
    spec TEXT NOT NULL DEFAULT '',
    phase TEXT NOT NULL DEFAULT 'todo',
    gate TEXT,
    reviewing INTEGER NOT NULL DEFAULT 0,
    agent_id TEXT,
    machine_id TEXT,
    route TEXT,
    owner_id TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT 'human',
    origin TEXT NOT NULL DEFAULT 'ui',
    tokens INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    gate_since INTEGER,
    archived_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS task_tags (
    task_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    PRIMARY KEY (task_id, tag_id)
  );

  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    executor TEXT NOT NULL,
    runtime TEXT NOT NULL,
    model TEXT,
    machine_id TEXT NOT NULL,
    branch TEXT,
    worktree TEXT,
    base_sha TEXT,
    head_sha TEXT,
    error TEXT,
    usage TEXT,
    started_at INTEGER NOT NULL,
    ended_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    title TEXT,
    content TEXT NOT NULL,
    meta TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    topic_id TEXT,
    task_id TEXT,
    run_id TEXT,
    role TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'text',
    content TEXT NOT NULL,
    meta TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS topics (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    brief TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_active_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    task_id TEXT,
    read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    rule TEXT NOT NULL,
    next_run_at INTEGER,
    enabled INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT,
    task_id TEXT,
    seq INTEGER NOT NULL,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS route_stats (
    id TEXT PRIMARY KEY,
    tier TEXT NOT NULL,
    executor TEXT NOT NULL,
    success INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    tokens INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id, seq);
  CREATE INDEX IF NOT EXISTS idx_tasks_phase ON tasks(phase);
  CREATE INDEX IF NOT EXISTS idx_runs_task ON runs(task_id, started_at);
  CREATE INDEX IF NOT EXISTS idx_messages_topic ON messages(topic_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_messages_task ON messages(task_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_events_run ON events(run_id, seq);
  CREATE INDEX IF NOT EXISTS idx_artifacts_task ON artifacts(task_id, kind, version);
  CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);
  `,
  `
  CREATE TABLE IF NOT EXISTS connections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    token_cipher TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  `,
  `
  ALTER TABLE messages ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
  `,
  `
  ALTER TABLE projects ADD COLUMN cli_placement TEXT NOT NULL DEFAULT 'remote';
  `,
  `
  ALTER TABLE tasks ADD COLUMN race_group TEXT;
  ALTER TABLE tasks ADD COLUMN race_label TEXT;
  `,
  `
  CREATE TABLE IF NOT EXISTS project_repos (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    machine_id TEXT NOT NULL,
    repo_path TEXT NOT NULL,
    remote_url TEXT,
    base_branch TEXT NOT NULL DEFAULT 'main',
    is_primary INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  INSERT INTO project_repos (id, project_id, name, machine_id, repo_path, remote_url, base_branch, is_primary, created_at)
  SELECT 'repo_' || id, id, name, machine_id, repo_path, remote_url, base_branch, 1, created_at FROM projects
  WHERE NOT EXISTS (SELECT 1 FROM project_repos WHERE project_id = projects.id AND is_primary = 1);
  ALTER TABLE tasks ADD COLUMN repo_id TEXT;
  ALTER TABLE tasks ADD COLUMN parent_id TEXT;
  UPDATE tasks SET repo_id = (SELECT id FROM project_repos WHERE project_id = tasks.project_id AND is_primary = 1) WHERE repo_id IS NULL;
  `,
  `
  CREATE TABLE IF NOT EXISTS task_automations (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    spec TEXT,
    agent_id TEXT,
    mode TEXT NOT NULL DEFAULT 'plan',
    interval_minutes INTEGER NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at INTEGER,
    next_run_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS task_automations (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    spec TEXT,
    agent_id TEXT,
    mode TEXT NOT NULL DEFAULT 'plan',
    interval_minutes INTEGER NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at INTEGER,
    next_run_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  `
  ALTER TABLE tasks ADD COLUMN repo_ids TEXT;
  ALTER TABLE runs ADD COLUMN repos TEXT;
  `,
  `
  ALTER TABLE tasks ADD COLUMN parent_id TEXT;
  `,
  `
  CREATE TABLE IF NOT EXISTS remote_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    token_cipher TEXT,
    created_at INTEGER NOT NULL
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS skills (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL DEFAULT 'team',
    project_id TEXT,
    agent_id TEXT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    source TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS skill_versions (
    id TEXT PRIMARY KEY,
    skill_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_memory (
    agent_id TEXT PRIMARY KEY,
    content TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  `
  ALTER TABLE topics ADD COLUMN autopilot INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE tasks ADD COLUMN topic_id TEXT;
  `,
  `
  CREATE TABLE IF NOT EXISTS drive_items (
    id TEXT PRIMARY KEY,
    parent_id TEXT,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    mime TEXT,
    size INTEGER NOT NULL DEFAULT 0,
    storage_path TEXT,
    trashed INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS oauth_connections (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    account TEXT,
    access_cipher TEXT NOT NULL,
    refresh_cipher TEXT,
    expires_at INTEGER,
    scopes TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  `
  ALTER TABLE agents ADD COLUMN quota_remaining INTEGER;
  ALTER TABLE agents ADD COLUMN quota_reset_at INTEGER;
  ALTER TABLE agents ADD COLUMN quota_note TEXT;
  ALTER TABLE agents ADD COLUMN account_label TEXT;
  `,
  `
  CREATE TABLE IF NOT EXISTS daemon_workers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    hostname TEXT NOT NULL,
    runtimes TEXT,
    concurrency INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'online',
    last_seen INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  `
  ALTER TABLE task_automations ADD COLUMN daily_time TEXT;
  `,
  `
  CREATE TABLE IF NOT EXISTS team_secrets (
    key TEXT PRIMARY KEY,
    cipher TEXT NOT NULL,
    note TEXT,
    updated_at INTEGER NOT NULL
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS agent_accounts (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    label TEXT NOT NULL,
    runtime TEXT,
    provider_id TEXT,
    model TEXT,
    thinking TEXT,
    quota_remaining INTEGER,
    created_at INTEGER NOT NULL
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS project_rules (
    project_id TEXT PRIMARY KEY,
    content TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS knowledge_entries (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL DEFAULT 'team',
    project_id TEXT,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    tags TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  `,
  `
  ALTER TABLE members ADD COLUMN username TEXT;
  ALTER TABLE members ADD COLUMN last_login_at INTEGER;
  CREATE TABLE IF NOT EXISTS member_credentials (
    member_id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    member_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  `,
];
