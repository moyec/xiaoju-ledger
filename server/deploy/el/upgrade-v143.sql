-- 仅用于已有 1.4.0 至 1.4.2 的 26 表库。停写并备份，选中业务库后执行一次。
-- 旧账本恢复次数从 0 开始，支付图标默认留空。保留原账单、成员和会员价格。
SET NAMES utf8mb4;
ALTER TABLE xj_book_space
    ADD COLUMN deleted_at DATETIME(3) NULL COMMENT '移入回收站时间（UTC）',
    ADD COLUMN generation INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '账本恢复次数',
    ADD INDEX idx_space_deleted (deleted_at),
    ADD CONSTRAINT chk_space_trash CHECK (deleted_at IS NULL OR kind IN ('private','family'));

ALTER TABLE xj_wallet ADD COLUMN icon VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL COMMENT '支付图标编码（空值用默认图标）' AFTER name;

CREATE TABLE xj_feedback (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT '反馈编号',
    account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '提交人账户 ID',
    request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '提交请求号（防重复）',
    category VARCHAR(12) NOT NULL COMMENT '类型（issue 问题、idea 建议、other 其他）',
    content VARCHAR(500) NOT NULL COMMENT '反馈内容',
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '提交时间（UTC）',
    reply VARCHAR(500) NULL COMMENT '反馈回复',
    replied_at DATETIME(3) NULL COMMENT '回复时间（UTC）',
    UNIQUE KEY uk_feedback_request (account_id, request_id),
    INDEX idx_feedback_account (account_id, id),
    INDEX idx_feedback_pending (replied_at, id),
    CHECK (category IN ('issue','idea','other')),
    CHECK (CHAR_LENGTH(TRIM(content)) > 0),
    CHECK ((reply IS NULL) = (replied_at IS NULL)),
    CHECK (reply IS NULL OR CHAR_LENGTH(TRIM(reply)) > 0),
    CONSTRAINT fk_feedback_account FOREIGN KEY (account_id) REFERENCES xj_account(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户反馈与回复';
