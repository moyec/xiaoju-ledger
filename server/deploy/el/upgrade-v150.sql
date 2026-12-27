-- 1.4.3 的 27 表库升级至 1.5.0。先停写并备份，再在选中的业务库执行一次。
-- 1.4.0 至 1.4.2 先执行 upgrade-v143.sql。下列操作不删除账本、订单或旧反馈。
SET NAMES utf8mb4;
SET time_zone = '+00:00';

ALTER TABLE xj_account
    ADD COLUMN user_no BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE COMMENT '用户编号',
    ADD INDEX idx_account_created (created_at),
    AUTO_INCREMENT = 10001;

ALTER TABLE xj_vip_member
    ADD COLUMN paused BOOLEAN NOT NULL DEFAULT FALSE COMMENT '是否暂停会员权益',
    ADD INDEX idx_member_expiry (expires_at);

ALTER TABLE xj_vip_order
    ADD COLUMN shipped_at DATETIME(3) NULL COMMENT '实际完成发货上报时间',
    ADD INDEX idx_order_paid (paid_at),
    ADD INDEX idx_order_created (created_at,order_no);

ALTER TABLE xj_vip_record
    ADD INDEX idx_record_user_event (account_id,id),
    ADD INDEX idx_record_time (occurred_at,action,account_id);

ALTER TABLE xj_feedback
    ADD COLUMN state VARCHAR(12) NOT NULL DEFAULT 'PENDING' COMMENT '会话状态（PENDING 待回复、ANSWERED 已回复、RESOLVED 已解决）',
    ADD COLUMN last_message_id BIGINT UNSIGNED NULL COMMENT '最新消息编号',
    ADD COLUMN message_count INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '对话消息数',
    ADD COLUMN read_message_id BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '用户已读消息位置',
    ADD COLUMN resolved_at DATETIME(3) NULL COMMENT '解决时间',
    ADD INDEX idx_feedback_state (state,last_message_id),
    ADD INDEX idx_feedback_recent (account_id,last_message_id);

ALTER TABLE xj_vip_record MODIFY COLUMN action VARCHAR(12) NOT NULL COMMENT '变动类型（试用、购买或退款）';
ALTER TABLE xj_feedback COMMENT='用户反馈会话', MODIFY COLUMN reply VARCHAR(500) NULL COMMENT '最新公开回复';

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

-- 会话列表按最新消息编号倒序。按历史时间统一编号，避免较早的回复盖过刚提交的反馈。
-- 同一会话问题与回复同毫秒时问题在前，旧时间异常时仍保留两边原始时间。
START TRANSACTION;
INSERT INTO xj_feedback_message (feedback_id,speaker,author,request_id,content,created_at)
SELECT f.id,IF(m.is_reply,'STAFF','USER'),
       IF(m.is_reply,'legacy',f.account_id),
       IF(m.is_reply,'original-reply','original'),
       IF(m.is_reply,f.reply,f.content),IF(m.is_reply,f.replied_at,f.created_at)
FROM xj_feedback f CROSS JOIN (SELECT 0 AS is_reply UNION ALL SELECT 1) m
WHERE m.is_reply=0 OR f.reply IS NOT NULL
ORDER BY IF(m.is_reply,GREATEST(f.created_at,f.replied_at),f.created_at), f.id, m.is_reply;
UPDATE xj_feedback f JOIN (
    SELECT feedback_id,MAX(id) AS mid,COUNT(*) AS cnt FROM xj_feedback_message GROUP BY feedback_id
) m ON f.id=m.feedback_id
SET f.state=IF(f.reply IS NULL,'PENDING','ANSWERED'), f.last_message_id=m.mid, f.message_count=m.cnt;
COMMIT;
