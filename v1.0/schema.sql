-- StreamerConnect v1.0 · Cloudflare D1 schema
-- 由 src/db.js 生成，请勿手改。

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('user', 'streamer')),
  username TEXT NOT NULL,
  display_name TEXT NOT NULL,
  uid INTEGER,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  room_id TEXT,
  room_name TEXT,
  intro TEXT NOT NULL DEFAULT '',
  security_question TEXT NOT NULL DEFAULT '',
  security_answer_hash TEXT NOT NULL DEFAULT '',
  streamer_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_username ON accounts (lower(username));

CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_uid ON accounts (uid) WHERE uid IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_room ON accounts (room_id) WHERE room_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_single_streamer ON accounts (role) WHERE role = 'streamer';

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  csrf TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions (account_id);

CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  streamer_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  offline_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_services_streamer ON services (streamer_id);

-- 发放冻结：先记在这里，到期或主播确认后才写进 cards / ledger。

CREATE TABLE IF NOT EXISTS pending_grants (
  id TEXT PRIMARY KEY,
  streamer_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'released', 'reclaimed')),
  created_at TEXT NOT NULL,
  release_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_pending_grants_streamer
  ON pending_grants (streamer_id, status, created_at);

CREATE INDEX IF NOT EXISTS idx_pending_grants_user
  ON pending_grants (user_id, status);

CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL,
  streamer_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  granted INTEGER NOT NULL DEFAULT 0,
  remaining INTEGER NOT NULL DEFAULT 0,
  held INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cards_service_user ON cards (service_id, user_id);

CREATE INDEX IF NOT EXISTS idx_cards_user ON cards (user_id);

CREATE INDEX IF NOT EXISTS idx_cards_streamer ON cards (streamer_id);

CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  card_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  streamer_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'canceled')),
  user_note TEXT NOT NULL DEFAULT '',
  streamer_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_requests_user ON requests (user_id, created_at);

CREATE INDEX IF NOT EXISTS idx_requests_streamer ON requests (streamer_id, status, created_at);

CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY,
  streamer_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  request_id TEXT,
  type TEXT NOT NULL CHECK (type IN ('grant', 'redeem', 'refund')),
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ledger_streamer ON ledger (streamer_id, created_at);

-- 观众通知：服务被移除、剩余次数被清除时写入；登录后以页面中央弹窗展示。

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  service_id TEXT,
  service_name TEXT NOT NULL DEFAULT '',
  remaining INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  read_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_notifications_user
  ON notifications (user_id, read_at, created_at);

CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger (user_id, created_at);

-- 发起核销：校验卡归属 + 冻结次数，任何一步失败整条 INSERT 回滚

CREATE TRIGGER IF NOT EXISTS trg_requests_pending
AFTER INSERT ON requests
WHEN NEW.status = 'pending'
BEGIN
  SELECT RAISE(ABORT, 'CARD_MISMATCH')
  WHERE NOT EXISTS (
    SELECT 1 FROM cards
    WHERE id = NEW.card_id
      AND service_id = NEW.service_id
      AND user_id = NEW.user_id
      AND streamer_id = NEW.streamer_id
  );

  SELECT RAISE(ABORT, 'INSUFFICIENT_AVAILABLE')
  WHERE (SELECT remaining - held FROM cards WHERE id = NEW.card_id) < NEW.amount;

  UPDATE cards
  SET held = held + NEW.amount,
      updated_at = NEW.created_at
  WHERE id = NEW.card_id;
END;

-- 只允许从 pending 变一次状态

CREATE TRIGGER IF NOT EXISTS trg_requests_guard
BEFORE UPDATE OF status ON requests
WHEN NEW.status <> OLD.status AND OLD.status <> 'pending'
BEGIN
  SELECT RAISE(ABORT, 'REQUEST_ALREADY_DECIDED');
END;

-- 通过 / 驳回 / 取消：先校验冻结额，再改卡，再记流水

CREATE TRIGGER IF NOT EXISTS trg_requests_decide
AFTER UPDATE OF status ON requests
WHEN OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected', 'canceled')
BEGIN
  SELECT RAISE(ABORT, 'HELD_UNDERFLOW')
  WHERE (SELECT held FROM cards WHERE id = NEW.card_id) < NEW.amount;

  UPDATE cards
  SET held = held - NEW.amount,
      remaining = CASE WHEN NEW.status = 'approved' THEN remaining - NEW.amount ELSE remaining END,
      updated_at = NEW.decided_at
  WHERE id = NEW.card_id;

  INSERT INTO ledger (
    id, streamer_id, user_id, service_id, request_id, type, amount, balance_after, note, created_at
  )
  VALUES (
    'lg_' || lower(hex(randomblob(8))),
    NEW.streamer_id,
    NEW.user_id,
    NEW.service_id,
    NEW.id,
    CASE WHEN NEW.status = 'approved' THEN 'redeem' ELSE 'refund' END,
    NEW.amount,
    (SELECT remaining FROM cards WHERE id = NEW.card_id),
    CASE
      WHEN NEW.status = 'approved' THEN COALESCE(NEW.streamer_note, '')
      WHEN NEW.status = 'canceled' THEN '观众取消'
      ELSE COALESCE(NEW.streamer_note, '')
    END,
    NEW.decided_at
  );
END;

-- 冻结发放只允许从 pending 变一次状态

CREATE TRIGGER IF NOT EXISTS trg_pending_grants_guard
BEFORE UPDATE OF status ON pending_grants
WHEN NEW.status <> OLD.status AND OLD.status <> 'pending'
BEGIN
  SELECT RAISE(ABORT, 'GRANT_ALREADY_DECIDED');
END;

-- 正式发放：入次数卡 + 记流水。到期自动释放和主播确认发放都走这里。

CREATE TRIGGER IF NOT EXISTS trg_pending_grants_release
AFTER UPDATE OF status ON pending_grants
WHEN OLD.status = 'pending' AND NEW.status = 'released'
BEGIN
  INSERT INTO cards
    (id, service_id, streamer_id, user_id, granted, remaining, held, note, created_at, updated_at)
  VALUES
    ('cd_' || lower(hex(randomblob(8))), NEW.service_id, NEW.streamer_id, NEW.user_id,
     NEW.amount, NEW.amount, 0, NEW.note, NEW.decided_at, NEW.decided_at)
  ON CONFLICT(service_id, user_id) DO UPDATE SET
    granted = cards.granted + NEW.amount,
    remaining = cards.remaining + NEW.amount,
    note = CASE WHEN NEW.note <> '' THEN NEW.note ELSE cards.note END,
    updated_at = NEW.decided_at;

  INSERT INTO ledger (
    id, streamer_id, user_id, service_id, request_id, type, amount, balance_after, note, created_at
  )
  VALUES (
    'lg_' || lower(hex(randomblob(8))),
    NEW.streamer_id,
    NEW.user_id,
    NEW.service_id,
    NULL,
    'grant',
    NEW.amount,
    (SELECT remaining FROM cards WHERE service_id = NEW.service_id AND user_id = NEW.user_id),
    NEW.note,
    NEW.decided_at
  );
END;
