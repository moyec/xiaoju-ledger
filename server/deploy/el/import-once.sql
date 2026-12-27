-- 可选的一次性离线导入。源库 ledger_source_demo 始终只读，目标是用 schema.sql 创建的空库 ledger_target_demo。
-- 先停写并备份，用 mysql 批处理执行，不加 --force。任意语句失败时连接关闭，事务自动回滚。
USE ledger_target_demo;
SET NAMES utf8mb4;
SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION';
CREATE TEMPORARY TABLE import_check (
    ok TINYINT NOT NULL CHECK (ok = 1)
);
START TRANSACTION WITH CONSISTENT SNAPSHOT;

-- 即使误选了已有数据的目标库，也不参与合并、不覆盖已有记录。
INSERT INTO import_check SELECT NOT EXISTS (SELECT 1 FROM xj_account);
INSERT INTO xj_account (id, identity_hash, created_at)
    SELECT id, identity_hash, created_at FROM ledger_source_demo.xj_account;
INSERT INTO xj_book_space (id, owner_id, title, kind) SELECT id, id, '日常账本', 'main' FROM xj_account;
INSERT INTO xj_session (token_hash, account_id, expires_at)
    SELECT token_hash, account_id, expires_at FROM ledger_source_demo.xj_session;
INSERT INTO xj_ledger (account_id, revision, mutation_id, book_version, nickname, hide_amount, updated_at)
    SELECT account_id, revision, mutation_id, book->>'$.version', book->>'$.name',
           CASE book->>'$.hide' WHEN 'true' THEN 1 WHEN 'false' THEN 0 END, updated_at
    FROM ledger_source_demo.xj_ledger;

-- 分类和支付方式的原顺序从 1 开始，已停用的条目也要保留。
INSERT INTO xj_category (account_id, category_id, name, icon, kind, enabled, sort_order)
SELECT l.account_id, c.id, c.name, c.icon, c.kind, c.enabled, c.pos
FROM ledger_source_demo.xj_ledger l
JOIN JSON_TABLE(l.book, '$.categories[*]' COLUMNS (
    pos FOR ORDINALITY, id VARCHAR(48) PATH '$.id', name VARCHAR(8) PATH '$.name',
    icon VARCHAR(16) PATH '$.icon', kind VARCHAR(3) PATH '$.kind', enabled TINYINT PATH '$.enabled'
)) c ON TRUE;

INSERT INTO xj_wallet (account_id, wallet_id, name, icon, enabled, sort_order)
SELECT l.account_id, w.id, w.name, w.icon, w.enabled, w.pos
FROM ledger_source_demo.xj_ledger l
JOIN JSON_TABLE(l.book, '$.wallets[*]' COLUMNS (
    pos FOR ORDINALITY, id VARCHAR(48) PATH '$.id', name VARCHAR(8) PATH '$.name',
    icon VARCHAR(24) PATH '$.icon' NULL ON EMPTY, enabled TINYINT PATH '$.enabled'
)) w ON TRUE;

-- 流水列表首项的顺序值最大。保留原日期、当地时间和整数分，不做时区或金额转换。
INSERT INTO xj_record (account_id, record_id, record_date, record_time, kind, category_id,
                       wallet_id, amount_fen, note, sort_order)
SELECT l.account_id, r.id, r.day_text, CONCAT(r.time_text, ':00'), r.kind, r.cat,
       r.method, r.amount_fen, r.note, JSON_LENGTH(l.book, '$.records') + 1 - r.pos
FROM ledger_source_demo.xj_ledger l
JOIN JSON_TABLE(l.book, '$.records[*]' COLUMNS (
    pos FOR ORDINALITY, id VARCHAR(48) PATH '$.id', day_text CHAR(10) PATH '$.date',
    time_text CHAR(5) PATH '$.time', kind VARCHAR(3) PATH '$.kind', cat VARCHAR(48) PATH '$.cat',
    method VARCHAR(48) PATH '$.method', amount_fen BIGINT PATH '$.value', note VARCHAR(80) PATH '$.note'
)) r ON TRUE;

-- 月份和分类编号是对象的键，按原键取值，保留没有任何分类额度的月份。
INSERT INTO xj_budget (account_id, budget_month, total_fen)
SELECT l.account_id, m.month_key, JSON_EXTRACT(l.book, CONCAT('$.budgets."', m.month_key, '".total'))
FROM ledger_source_demo.xj_ledger l
JOIN JSON_TABLE(JSON_KEYS(l.book, '$.budgets'), '$[*]' COLUMNS (month_key CHAR(7) PATH '$')) m ON TRUE;

INSERT INTO xj_budget_part (account_id, budget_month, category_id, amount_fen)
SELECT l.account_id, b.budget_month, c.id,
       JSON_EXTRACT(JSON_EXTRACT(l.book, CONCAT('$.budgets."', b.budget_month, '".parts')),
                    CONCAT('$.', JSON_QUOTE(c.id)))
FROM ledger_source_demo.xj_ledger l
JOIN xj_budget b ON b.account_id = l.account_id
JOIN JSON_TABLE(JSON_KEYS(l.book, CONCAT('$.budgets."', b.budget_month, '".parts')),
                '$[*]' COLUMNS (id VARCHAR(48) PATH '$')) c ON TRUE;

-- 按账户核对各列表长度及每个月的分类预算数，检查不通过则禁止提交。
INSERT INTO import_check
SELECT (SELECT COUNT(*) FROM xj_category c WHERE c.account_id = l.account_id) = JSON_LENGTH(l.book, '$.categories')
   AND (SELECT COUNT(*) FROM xj_wallet w WHERE w.account_id = l.account_id) = JSON_LENGTH(l.book, '$.wallets')
   AND (SELECT COUNT(*) FROM xj_record r WHERE r.account_id = l.account_id) = JSON_LENGTH(l.book, '$.records')
   AND (SELECT COUNT(*) FROM xj_budget b WHERE b.account_id = l.account_id) = JSON_LENGTH(l.book, '$.budgets')
FROM ledger_source_demo.xj_ledger l;

INSERT INTO import_check
SELECT (SELECT COUNT(*) FROM xj_budget_part p
        WHERE p.account_id = b.account_id AND p.budget_month = b.budget_month)
       = JSON_LENGTH(l.book, CONCAT('$.budgets."', b.budget_month, '".parts'))
FROM ledger_source_demo.xj_ledger l JOIN xj_budget b ON b.account_id = l.account_id;

COMMIT;
SELECT (SELECT COUNT(*) FROM xj_account) AS accounts,
       (SELECT COUNT(*) FROM xj_ledger) AS ledgers,
       (SELECT COUNT(*) FROM xj_record) AS records,
       (SELECT COUNT(*) FROM xj_budget) AS monthly_budgets,
       (SELECT COUNT(*) FROM xj_budget_part) AS category_budgets;
