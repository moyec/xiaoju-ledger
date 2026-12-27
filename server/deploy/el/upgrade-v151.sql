-- 仅用于 1.5.0 业务库。备份后执行一次，已有用户编号保持不变。
-- 旧昵称继续从本人的日常账本读取，第一次保存个人信息后以账号资料为准。
SET NAMES utf8mb4;
ALTER TABLE xj_account
    ADD COLUMN nickname VARCHAR(12) NULL COMMENT '个人昵称' AFTER user_no,
    ADD COLUMN avatar VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'diary' COMMENT '内置头像代号' AFTER nickname,
    ADD COLUMN profile_revision BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '个人资料版本' AFTER avatar;
