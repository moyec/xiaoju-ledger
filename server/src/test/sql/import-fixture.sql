-- 仅在 test_mysql.py 新建的隔离实例中构造源数据。固定测试令牌便于经过真实鉴权读取导入结果。
CREATE DATABASE ledger_source_demo CHARACTER SET utf8mb4;
USE ledger_source_demo;
CREATE TABLE xj_account LIKE ledger_target_demo.xj_account;
CREATE TABLE xj_session LIKE ledger_target_demo.xj_session;
CREATE TABLE xj_ledger (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    revision BIGINT UNSIGNED NOT NULL,
    mutation_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    book JSON NOT NULL,
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SET @owner = '00000000-0000-0000-0000-000000000001';
SET @other = '00000000-0000-0000-0000-000000000002';
INSERT INTO xj_account (id, identity_hash) VALUES (@owner, REPEAT('1', 64)), (@other, REPEAT('2', 64));
INSERT INTO xj_session (token_hash, account_id, expires_at)
    VALUES (SHA2(REPEAT('T', 43), 256), @owner, CURRENT_TIMESTAMP(3) + INTERVAL 12 HOUR),
           (SHA2(REPEAT('U', 43), 256), @other, CURRENT_TIMESTAMP(3) + INTERVAL 12 HOUR);

SET @book = '{
    "version":1,"name":"小橘🍊","hide":true,
    "categories":[
        {"id":"FOOD","name":"旧餐饮","icon":"food","kind":"out","enabled":false},
        {"id":"salary","name":"工资","icon":"salary","kind":"in","enabled":true},
        {"id":"food","name":"餐饮","icon":"food","kind":"out","enabled":true}
    ],
    "wallets":[{"id":"p1","name":"现金","enabled":false},{"id":"p0","name":"零钱","enabled":true}],
    "records":[
        {"id":"r2","date":"2024-02-29","time":"00:00","kind":"out","cat":"FOOD","method":"p1","value":3200,"note":"午饭🍊"},
        {"id":"r1","date":"2026-12-20","time":"23:59","kind":"in","cat":"salary","method":"p0","value":9999999999,"note":""}
    ],
    "budgets":{"2024-02":{"total":500000,"parts":{"FOOD":100,"food":9999}},"2026-12":{"total":9999999999,"parts":{}}}
}';
INSERT INTO xj_ledger (account_id, revision, mutation_id, book, updated_at) VALUES
    (@owner, 12, 'migration_001', @book, '2026-01-05 08:01:02.345'),
    (@other, 1, 'migration_002', JSON_SET(@book, '$.hide', CAST('false' AS JSON),
        '$.records', JSON_ARRAY(), '$.budgets', JSON_OBJECT()), '2026-01-06 16:12:12.867');
