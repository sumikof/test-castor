-- Development seed for docker compose (SEED_DEV_DATA=1, the default). Idempotent: fixed ids and
-- INSERT OR IGNORE, so it runs on every container start. Never run it against a deployed database.
-- Login: admin@example.com / dev-admin-password
-- password_hash: PBKDF2-SHA256 PHC (100000 iterations = the Workers maximum, ADR-0013; fixed salt
-- "tms-dev-seed-sal"), the legacy format.
INSERT OR IGNORE INTO organizations (id, name, created_at, updated_at)
VALUES ('00000000-0000-4000-8000-000000000001', 'Dev Organization', 1767225600000, 1767225600000);

INSERT OR IGNORE INTO users (id, organization_id, email, password_hash, display_name, role, last_login_at, created_at, updated_at)
VALUES (
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000001',
  'admin@example.com',
  '$pbkdf2-sha256$i=100000$dG1zLWRldi1zZWVkLXNhbA$CRBkRYkzvZ7m/mkCz/H2InT0LXdNvZ2ssDYp3hqSScE',
  'Dev Admin',
  'admin',
  NULL,
  1767225600000,
  1767225600000
);

-- Dev volumes seeded before ADR-0013 hold the 600000-iteration hash, which the runtime refuses.
UPDATE users SET password_hash = '$pbkdf2-sha256$i=100000$dG1zLWRldi1zZWVkLXNhbA$CRBkRYkzvZ7m/mkCz/H2InT0LXdNvZ2ssDYp3hqSScE'
WHERE id = '00000000-0000-4000-8000-000000000002'
  AND password_hash = '$pbkdf2-sha256$i=600000$dG1zLWRldi1zZWVkLXNhbA$kI4RMofk5uTJqV2OEZ9hKYL51crM5o/HfrLPlaBFeJc';

INSERT OR IGNORE INTO projects (id, organization_id, name, repo_url, created_at, updated_at)
VALUES (
  '00000000-0000-4000-8000-000000000003',
  '00000000-0000-4000-8000-000000000001',
  'Sample Project',
  'https://example.com/sample.git',
  1767225600000,
  1767225600000
);

INSERT OR IGNORE INTO test_cases (id, project_id, title, target, category, given, "when", "then", status, ownership, created_origin, version, human_updated_at, created_at)
VALUES (
  '00000000-0000-4000-8000-000000000004',
  '00000000-0000-4000-8000-000000000003',
  'ログインできる',
  '/login',
  'normal',
  '登録済みのユーザーがいる',
  '正しいメールアドレスとパスワードでログインする',
  'プロジェクト一覧が表示される',
  'draft',
  'human',
  'manual',
  1,
  1767225600000,
  1767225600000
);

INSERT OR IGNORE INTO test_case_history (id, test_case_id, actor, action, delta, created_at)
VALUES (
  '00000000-0000-4000-8000-000000000005',
  '00000000-0000-4000-8000-000000000004',
  'user:00000000-0000-4000-8000-000000000002',
  'created',
  '{}',
  1767225600000
);
