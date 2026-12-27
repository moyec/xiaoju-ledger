-- 仅在已选中的空库执行。请勿对已有业务库执行此脚本。
SET NAMES utf8mb4;

CREATE TABLE xj_account (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY
        COMMENT '账户 ID（UUID）',
    identity_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE
        COMMENT '微信身份摘要（SHA-256）',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        COMMENT '账户创建时间',
    user_no BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE COMMENT '用户编号',
    nickname VARCHAR(12) NULL COMMENT '个人昵称',
    avatar VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'diary' COMMENT '内置头像代号',
    profile_revision BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '个人资料版本',
    INDEX idx_account_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='微信用户账户';
ALTER TABLE xj_account AUTO_INCREMENT = 10001;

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

CREATE TABLE xj_book_space (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT '账本 ID',
    owner_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '创建人账户 ID',
    title VARCHAR(16) NOT NULL COMMENT '账本名称',
    kind VARCHAR(8) NOT NULL COMMENT '类型（main 默认、private 个人、family 共享、history 快照）',
    source_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '快照来源账本 ID',
    source_rev BIGINT UNSIGNED NULL COMMENT '快照来源版本',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '创建时间',
    deleted_at DATETIME(3) NULL COMMENT '移入回收站时间（UTC）',
    generation INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '账本恢复次数',
    INDEX idx_space_owner (owner_id, kind),
    INDEX idx_space_deleted (deleted_at),
    INDEX idx_space_history (source_id, created_at),
    CONSTRAINT chk_space_trash CHECK (deleted_at IS NULL OR kind IN ('private','family')),
    CHECK (kind IN ('main','private','family','history')),
    CHECK ((kind = 'main') = (id = owner_id)),
    CHECK ((kind = 'history') = (source_id IS NOT NULL AND source_rev IS NOT NULL)),
    CONSTRAINT fk_space_user FOREIGN KEY (owner_id) REFERENCES xj_account(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='账本与归属';

CREATE TABLE xj_book_member (
    book_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '共享账本 ID',
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '成员账户 ID',
    alias VARCHAR(12) NOT NULL COMMENT '成员昵称',
    joined_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '加入时间',
    PRIMARY KEY (book_id, account_id),
    CONSTRAINT fk_member_book FOREIGN KEY (book_id) REFERENCES xj_book_space(id) ON DELETE CASCADE,
    CONSTRAINT fk_member_user FOREIGN KEY (account_id) REFERENCES xj_account(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='家庭账本成员';

CREATE TABLE xj_book_invite (
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT '一次性邀请码摘要',
    book_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '共享账本 ID',
    expires_at TIMESTAMP(3) NOT NULL COMMENT '过期时间',
    UNIQUE KEY uk_invite_book (book_id),
    CONSTRAINT fk_invite_space FOREIGN KEY (book_id) REFERENCES xj_book_space(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='家庭账本邀请';

CREATE TABLE xj_ledger (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY
        COMMENT '账本 ID',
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
    CONSTRAINT fk_ledger_space FOREIGN KEY (account_id) REFERENCES xj_book_space(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  COMMENT='账本基本信息';

CREATE TABLE xj_category (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '账本 ID',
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
        COMMENT '账本 ID',
    wallet_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL
        COMMENT '收付款方式 ID',
    name VARCHAR(8) NOT NULL
        COMMENT '收付款方式名称',
    icon VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '支付图标编码（空值用默认图标）',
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
        COMMENT '账本 ID',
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
        COMMENT '账本 ID',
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
        COMMENT '账本 ID',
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
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '账本 ID',
    revision BIGINT UNSIGNED NOT NULL COMMENT '提交后的同步版本号',
    mutation_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '客户端请求 ID',
    payload_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '请求摘要（SHA-256）',
    settings_changed BOOLEAN NOT NULL COMMENT '设置是否变更（0 否，1 是）',
    PRIMARY KEY (account_id, revision),
    UNIQUE KEY uk_sync_request (account_id, mutation_id),
    CONSTRAINT fk_commit_ledger FOREIGN KEY (account_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='增量同步回执';

CREATE TABLE xj_record_change (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '账本 ID',
    record_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '变更的账单 ID',
    revision BIGINT UNSIGNED NOT NULL COMMENT '账单最近变更版本号',
    PRIMARY KEY (account_id, record_id),
    INDEX idx_change_revision (account_id, revision),
    CONSTRAINT fk_change_commit FOREIGN KEY (account_id, revision)
        REFERENCES xj_sync_commit(account_id, revision) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='账单变更索引';

CREATE TABLE xj_vip_plan (
    code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT '套餐编码',
    title VARCHAR(16) NOT NULL COMMENT '套餐名称',
    months SMALLINT UNSIGNED NOT NULL COMMENT '会员月数',
    price_fen INT UNSIGNED NOT NULL COMMENT '售价（分）',
    product_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE COMMENT '内部商品编码',
    recommended BOOLEAN NOT NULL DEFAULT FALSE COMMENT '是否推荐',
    sort_order INT NOT NULL DEFAULT 0 COMMENT '显示顺序（升序）',
    enabled BOOLEAN NOT NULL DEFAULT TRUE COMMENT '是否上架',
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '修改时间',
    CHECK (price_fen BETWEEN 1 AND 99999999),
    CHECK (months BETWEEN 1 AND 120),
    CHECK (recommended IN (0,1) AND enabled IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员套餐与售价';

-- 仅首次建表时初始化。后续价格在套餐表中配置，服务启动和小程序更新均不会重置。
INSERT INTO xj_vip_plan (code, title, months, price_fen, product_id, recommended, sort_order)
VALUES ('month', '月度', 1, 300, 'xj_month', 0, 10),
       ('quarter', '季度', 3, 800, 'xj_quarter', 0, 20),
       ('year', '年度', 12, 1800, 'xj_year', 1, 30);

CREATE TABLE xj_vip_member (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT '会员账户 ID',
    trial_at TIMESTAMP(3) NULL COMMENT '首次试用时间',
    expires_at DATETIME(3) NULL COMMENT '权益截止时间（UTC）',
    CONSTRAINT fk_vip_account FOREIGN KEY (account_id) REFERENCES xj_account(id) ON DELETE CASCADE,
    paused BOOLEAN NOT NULL DEFAULT FALSE COMMENT '是否暂停会员权益',
    INDEX idx_member_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员有效期';

CREATE TABLE xj_vip_order (
    order_no CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT '商户订单号',
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '购买人账户 ID',
    request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '幂等请求号',
    plan_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '套餐编码',
    title VARCHAR(16) NOT NULL COMMENT '下单时套餐名称',
    months SMALLINT UNSIGNED NOT NULL COMMENT '下单时会员月数',
    amount_fen INT UNSIGNED NOT NULL COMMENT '应付金额（分）',
    product_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '下单时商品编码',
    environment TINYINT UNSIGNED NOT NULL COMMENT '支付渠道（2 微信商户、0 旧正式、1 旧沙箱）',
    state VARCHAR(12) NOT NULL COMMENT '状态（PENDING 待付、PAID 已付、CLOSED 关闭、REFUNDED 已退）',
    trade_no VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE COMMENT '微信订单号',
    delivered BOOLEAN NOT NULL DEFAULT FALSE COMMENT '是否完成权益交付及所需上报',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '下单时间',
    paid_at TIMESTAMP(3) NULL COMMENT '首次确认支付时间',
    checked_at TIMESTAMP(3) NULL COMMENT '最近查单时间',
    UNIQUE KEY uk_order_request (account_id, request_id),
    INDEX idx_order_user (account_id, created_at),
    INDEX idx_order_check (state, checked_at),
    CONSTRAINT fk_order_user FOREIGN KEY (account_id) REFERENCES xj_account(id),
    shipped_at DATETIME(3) NULL COMMENT '实际完成发货上报时间',
    INDEX idx_order_paid (paid_at),
    INDEX idx_order_created (created_at,order_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员购买订单';

CREATE TABLE xj_vip_refund (
    wx_refund_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT '微信退款单号',
    merchant_refund_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE COMMENT '商户退款单号',
    order_no CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '原商户订单号',
    trade_no VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '原微信订单号',
    refund_fen INT UNSIGNED NOT NULL COMMENT '本次退款金额（分）',
    received_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '收到成功通知的时间',
    INDEX idx_vip_refund_order (order_no, trade_no),
    CHECK (refund_fen > 0),
    CONSTRAINT fk_vip_refund_order FOREIGN KEY (order_no) REFERENCES xj_vip_order(order_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员支付退款通知';

CREATE TABLE xj_vip_record (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '变动序号',
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '会员账户 ID',
    order_no CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '关联订单号',
    action VARCHAR(12) NOT NULL COMMENT '变动类型（试用、购买或退款）',
    occurred_at DATETIME(3) NOT NULL COMMENT '变动时间（UTC）',
    valid_until DATETIME(3) NOT NULL COMMENT '变动后截止时间（UTC）',
    UNIQUE KEY uk_record_order (order_no, action),
    CONSTRAINT fk_vip_record_user FOREIGN KEY (account_id) REFERENCES xj_account(id) ON DELETE CASCADE,
    CONSTRAINT fk_vip_record_order FOREIGN KEY (order_no) REFERENCES xj_vip_order(order_no),
    INDEX idx_record_user_event (account_id,id),
    INDEX idx_record_time (occurred_at,action,account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员权益变动';

CREATE TABLE xj_wechat_contact (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT '账户 ID',
    encrypted_id VARBINARY(256) NOT NULL COMMENT '加密的微信 OpenID',
    CONSTRAINT fk_contact_user FOREIGN KEY (account_id) REFERENCES xj_account(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='订阅提醒所需微信身份';

CREATE TABLE xj_reminder (
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT '账户 ID',
    time_text CHAR(5) NOT NULL COMMENT '提醒时间（北京时间 HH:mm）',
    due_at DATETIME(3) NOT NULL COMMENT '本次提醒时间（UTC）',
    state VARCHAR(12) NOT NULL COMMENT '状态（WAITING 待发、SENDING 发送中、SENT 已发、FAILED 失败）',
    receipt_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '本次订阅请求号',
    INDEX idx_reminder_send (state, due_at),
    CONSTRAINT fk_reminder_user FOREIGN KEY (account_id) REFERENCES xj_account(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='一次性微信记账提醒';

CREATE TABLE xj_book_goal (
    book_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT '账本 ID',
    goal_fen BIGINT UNSIGNED NOT NULL COMMENT '储蓄目标（分，0 表示未设置）',
    CONSTRAINT fk_goal_book FOREIGN KEY (book_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='账本储蓄目标';

CREATE TABLE xj_template (
    book_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '账本 ID',
    item_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '编号',
    title VARCHAR(16) NOT NULL COMMENT '名称',
    kind VARCHAR(3) NOT NULL COMMENT '类型（in 收入、out 支出）',
    category_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '分类 ID',
    wallet_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '收付款方式 ID',
    amount_fen BIGINT UNSIGNED NOT NULL COMMENT '金额（分）',
    note VARCHAR(80) NOT NULL COMMENT '备注',
    sort_order INT UNSIGNED NOT NULL COMMENT '显示顺序（升序）',
    PRIMARY KEY (book_id, item_id),
    CONSTRAINT fk_template_book FOREIGN KEY (book_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='快捷记账模板';

CREATE TABLE xj_cycle (
    book_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '账本 ID',
    item_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '编号',
    title VARCHAR(16) NOT NULL COMMENT '名称',
    kind VARCHAR(3) NOT NULL COMMENT '类型（in 收入、out 支出）',
    category_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '分类 ID',
    wallet_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '收付款方式 ID',
    amount_fen BIGINT UNSIGNED NOT NULL COMMENT '金额（分）',
    note VARCHAR(80) NOT NULL COMMENT '备注',
    frequency VARCHAR(8) NOT NULL COMMENT '周期（日、周、月、年）',
    start_date DATE NOT NULL COMMENT '首期日期',
    next_date DATE NOT NULL COMMENT '下次执行日期',
    auto_post BOOLEAN NOT NULL COMMENT '是否自动记账',
    paused BOOLEAN NOT NULL COMMENT '是否暂停',
    sort_order INT UNSIGNED NOT NULL COMMENT '显示顺序（升序）',
    PRIMARY KEY (book_id, item_id),
    INDEX idx_cycle_due (auto_post, paused, next_date),
    CONSTRAINT fk_cycle_book FOREIGN KEY (book_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='周期记账规则';

CREATE TABLE xj_asset (
    book_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '账本 ID',
    wallet_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '收付款方式 ID',
    asset_type VARCHAR(8) NOT NULL COMMENT '类型（现金、银行、信用、其他）',
    opening_fen BIGINT NOT NULL COMMENT '期初余额（分）',
    sort_order INT UNSIGNED NOT NULL COMMENT '显示顺序（升序）',
    PRIMARY KEY (book_id, wallet_id),
    CONSTRAINT fk_asset_book FOREIGN KEY (book_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='资产账户';

CREATE TABLE xj_movement (
    book_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '账本 ID',
    item_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '流水 ID',
    move_type VARCHAR(8) NOT NULL COMMENT '类型（转账、还款、调账）',
    source_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '转出账户 ID（调账留空）',
    target_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '转入账户 ID',
    move_date DATE NOT NULL COMMENT '发生日期',
    amount_fen BIGINT NOT NULL COMMENT '变动金额（分）',
    note VARCHAR(80) NOT NULL COMMENT '备注',
    sort_order INT UNSIGNED NOT NULL COMMENT '显示顺序（升序）',
    PRIMARY KEY (book_id, item_id),
    CONSTRAINT fk_movement_book FOREIGN KEY (book_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='账户内部流水';

CREATE TABLE xj_refund (
    book_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '账本 ID',
    item_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '退款 ID',
    record_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '原支出账单 ID',
    refund_date DATE NOT NULL COMMENT '退款日期',
    amount_fen BIGINT UNSIGNED NOT NULL COMMENT '退款金额（分）',
    note VARCHAR(80) NOT NULL COMMENT '备注',
    sort_order INT UNSIGNED NOT NULL COMMENT '显示顺序（升序）',
    PRIMARY KEY (book_id, item_id),
    CONSTRAINT fk_refund_record FOREIGN KEY (book_id, record_id) REFERENCES xj_record(account_id, record_id) ON DELETE CASCADE,
    CONSTRAINT fk_refund_book FOREIGN KEY (book_id) REFERENCES xj_ledger(account_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='支出退款';

CREATE TABLE xj_feedback (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '反馈编号',
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '提交人账户 ID',
    request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '提交请求号（防重复）',
    category VARCHAR(12) NOT NULL COMMENT '类型（issue 问题、idea 建议、other 其他）',
    content VARCHAR(500) NOT NULL COMMENT '反馈内容',
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '提交时间（UTC）',
    reply VARCHAR(500) NULL COMMENT '最新公开回复',
    replied_at DATETIME(3) NULL COMMENT '回复时间（UTC）',
    UNIQUE KEY uk_feedback_request (account_id, request_id),
    INDEX idx_feedback_account (account_id, id),
    INDEX idx_feedback_pending (replied_at, id),
    CHECK (category IN ('issue','idea','other')),
    CHECK (CHAR_LENGTH(TRIM(content)) > 0),
    CHECK ((reply IS NULL) = (replied_at IS NULL)),
    CHECK (reply IS NULL OR CHAR_LENGTH(TRIM(reply)) > 0),
    CONSTRAINT fk_feedback_account FOREIGN KEY (account_id) REFERENCES xj_account(id) ON DELETE CASCADE,
    state VARCHAR(12) NOT NULL DEFAULT 'PENDING' COMMENT '会话状态（PENDING 待回复、ANSWERED 已回复、RESOLVED 已解决）',
    last_message_id BIGINT UNSIGNED NULL COMMENT '最新消息编号',
    message_count INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '对话消息数',
    read_message_id BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '用户已读消息位置',
    resolved_at DATETIME(3) NULL COMMENT '解决时间',
    INDEX idx_feedback_state (state,last_message_id),
    INDEX idx_feedback_recent (account_id,last_message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户反馈会话';

CREATE TABLE xj_app_setting (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY COMMENT '全局配置编号',
    trial_days SMALLINT UNSIGNED NOT NULL COMMENT '试用天数',
    trial_enabled BOOLEAN NOT NULL COMMENT '允许新用户试用',
    feedback_enabled BOOLEAN NOT NULL COMMENT '允许新建反馈',
    CHECK (trial_days BETWEEN 1 AND 365)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员与反馈设置';

INSERT INTO xj_app_setting (id,trial_days,trial_enabled,feedback_enabled) VALUES (1,7,1,1);

CREATE TABLE xj_feedback_message (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '消息编号',
    feedback_id BIGINT UNSIGNED NOT NULL COMMENT '反馈编号',
    speaker VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '来源（USER 用户、STAFF 客服）',
    author VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '发送者内部标识',
    request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '发送请求号',
    content VARCHAR(500) NOT NULL COMMENT '消息正文',
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '发送时间',
    UNIQUE KEY uk_message_request (feedback_id,author,request_id),
    INDEX idx_message_thread (feedback_id,id),
    CHECK (speaker IN ('USER','STAFF')),
    CONSTRAINT fk_message_thread FOREIGN KEY (feedback_id) REFERENCES xj_feedback(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='反馈会话消息';
