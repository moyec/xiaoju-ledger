-- 1.4.2 账本表，仅供隔离环境验证原地升级。
CREATE TABLE xj_book_space (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT '账本 ID',
    owner_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '创建人账户 ID',
    title VARCHAR(16) NOT NULL COMMENT '账本名称',
    kind VARCHAR(8) NOT NULL COMMENT '类型（main 默认、private 个人、family 共享、history 快照）',
    source_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '快照来源账本 ID',
    source_rev BIGINT UNSIGNED NULL COMMENT '快照来源版本',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
    INDEX idx_space_owner (owner_id, kind),
    INDEX idx_space_history (source_id, created_at),
    CHECK (kind IN ('main','private','family','history')),
    CHECK ((kind = 'main') = (id = owner_id)),
    CHECK ((kind = 'history') = (source_id IS NOT NULL AND source_rev IS NOT NULL)),
    CONSTRAINT fk_space_user FOREIGN KEY (owner_id) REFERENCES xj_account(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='账本与归属';
