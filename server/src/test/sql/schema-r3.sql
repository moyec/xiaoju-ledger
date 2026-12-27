-- 仅在已选中的空库执行。已有数据请先备份，参见 README.md 的升级说明。
SET NAMES utf8mb4;

CREATE TABLE xj_account (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY
        COMMENT '账户 ID（UUID）',
    identity_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE
        COMMENT '微信身份摘要（SHA-256）',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        COMMENT '账户创建时间'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='微信用户账户';

CREATE TABLE xj_session (
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY
        COMMENT '登录令牌摘要（SHA-256）',
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '所属账户 ID',
    expires_at TIMESTAMP(3) NOT NULL
        COMMENT '会话到期时间',
    INDEX idx_session_expiry (expires_at),
    CONSTRAINT fk_session_account FOREIGN KEY (account_id) REFERENCES xj_account(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='微信登录会话';

CREATE TABLE xj_ledger (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY
        COMMENT '所属账户 ID',
    revision BIGINT UNSIGNED NOT NULL
        COMMENT '账本同步版本号',
    mutation_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '最近成功提交的请求 ID',
    book_version TINYINT UNSIGNED NOT NULL
        COMMENT '账本格式版本号',
    nickname VARCHAR(12) NOT NULL
        COMMENT '用户昵称',
    hide_amount BOOLEAN NOT NULL
        COMMENT '隐藏金额（0 显示，1 隐藏）',
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
        COMMENT '账本最后更新时间',
    CHECK (book_version = 1),
    CHECK (hide_amount IN (0, 1)),
    CONSTRAINT fk_ledger_owner FOREIGN KEY (account_id) REFERENCES xj_account(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='个人账本基本信息';

CREATE TABLE xj_category (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '所属账户 ID',
    category_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '分类 ID',
    name VARCHAR(8) NOT NULL
        COMMENT '分类名称',
    icon VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '分类图标名称',
    kind VARCHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '收支类型（in 收入，out 支出）',
    enabled BOOLEAN NOT NULL
        COMMENT '启用状态（0 停用，1 启用）',
    sort_order INT UNSIGNED NOT NULL
        COMMENT '显示顺序（升序）',
    PRIMARY KEY (account_id, category_id),
    CHECK (kind IN ('in', 'out')),
    CHECK (enabled IN (0, 1)),
    CONSTRAINT fk_category_ledger FOREIGN KEY (account_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='收支分类';

CREATE TABLE xj_wallet (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '所属账户 ID',
    wallet_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '收付款方式 ID',
    name VARCHAR(8) NOT NULL
        COMMENT '收付款方式名称',
    enabled BOOLEAN NOT NULL
        COMMENT '启用状态（0 停用，1 启用）',
    sort_order INT UNSIGNED NOT NULL
        COMMENT '显示顺序（升序）',
    PRIMARY KEY (account_id, wallet_id),
    CHECK (enabled IN (0, 1)),
    CONSTRAINT fk_wallet_ledger FOREIGN KEY (account_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='收付款方式';

CREATE TABLE xj_record (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '所属账户 ID',
    record_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '账单 ID',
    record_date DATE NOT NULL
        COMMENT '记账日期',
    record_time TIME NOT NULL
        COMMENT '记账时间（HH:mm）',
    kind VARCHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '收支类型（in 收入，out 支出）',
    category_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '分类 ID',
    wallet_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '收付款方式 ID',
    amount_fen BIGINT UNSIGNED NOT NULL
        COMMENT '收支金额（分）',
    note VARCHAR(80) NOT NULL
        COMMENT '账单备注',
    sort_order BIGINT UNSIGNED NOT NULL
        COMMENT '显示顺序（降序）',
    PRIMARY KEY (account_id, record_id),
    INDEX idx_record_date (account_id, record_date, record_time),
    INDEX idx_record_category_date (account_id, category_id, record_date),
    INDEX idx_record_order (account_id, sort_order),
    CHECK (kind IN ('in', 'out')),
    CHECK (record_time BETWEEN '00:00:00' AND '23:59:00' AND SECOND(record_time) = 0),
    CHECK (amount_fen BETWEEN 1 AND 9999999999),
    CONSTRAINT fk_record_category FOREIGN KEY (account_id, category_id)
        REFERENCES xj_category(account_id, category_id) ON DELETE CASCADE,
    CONSTRAINT fk_record_wallet FOREIGN KEY (account_id, wallet_id)
        REFERENCES xj_wallet(account_id, wallet_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='收支流水（每笔一行）';

CREATE TABLE xj_budget (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '所属账户 ID',
    budget_month CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '预算月份（YYYY-MM）',
    total_fen BIGINT UNSIGNED NOT NULL
        COMMENT '月总预算（分）',
    PRIMARY KEY (account_id, budget_month),
    CHECK (total_fen BETWEEN 1 AND 9999999999),
    CONSTRAINT fk_budget_ledger FOREIGN KEY (account_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='月度总预算';

CREATE TABLE xj_budget_part (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '所属账户 ID',
    budget_month CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '预算月份（YYYY-MM）',
    category_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '支出分类 ID',
    amount_fen BIGINT UNSIGNED NOT NULL
        COMMENT '分类预算金额（分）',
    PRIMARY KEY (account_id, budget_month, category_id),
    CHECK (amount_fen BETWEEN 1 AND 9999999999),
    CONSTRAINT fk_part_budget FOREIGN KEY (account_id, budget_month)
        REFERENCES xj_budget(account_id, budget_month) ON DELETE CASCADE,
    CONSTRAINT fk_part_category FOREIGN KEY (account_id, category_id)
        REFERENCES xj_category(account_id, category_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='月度分类预算';

CREATE TABLE xj_sync_commit (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '所属账户 ID',
    revision BIGINT UNSIGNED NOT NULL COMMENT '提交后的同步版本号',
    mutation_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '客户端请求 ID',
    payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '请求摘要（SHA-256）',
    settings_changed BOOLEAN NOT NULL COMMENT '设置是否变更（0 否，1 是）',
    PRIMARY KEY (account_id, revision),
    UNIQUE KEY uk_sync_request (account_id, mutation_id),
    CONSTRAINT fk_commit_ledger FOREIGN KEY (account_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='增量同步回执';

CREATE TABLE xj_record_change (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '所属账户 ID',
    record_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '变更的账单 ID',
    revision BIGINT UNSIGNED NOT NULL COMMENT '账单最近变更版本号',
    PRIMARY KEY (account_id, record_id),
    INDEX idx_change_revision (account_id, revision),
    CONSTRAINT fk_change_commit FOREIGN KEY (account_id, revision)
        REFERENCES xj_sync_commit(account_id, revision) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='账单变更索引';
