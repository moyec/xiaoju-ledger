-- 仅用于已有 1.4.0 的 26 表业务库。可选同步注释，不初始化套餐、不修改订单值。
-- 请先备份，选中实际业务库后执行。新库或刚执行 upgrade-v14.sql 的库无需运行。
ALTER TABLE xj_vip_plan
    MODIFY COLUMN product_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '内部商品编码',
    ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE xj_vip_order
    MODIFY COLUMN product_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '下单时商品编码',
    MODIFY COLUMN environment TINYINT UNSIGNED NOT NULL COMMENT '支付渠道（2 微信商户、0 旧正式、1 旧沙箱）',
    MODIFY COLUMN delivered BOOLEAN NOT NULL DEFAULT FALSE COMMENT '是否完成权益交付及所需上报',
    ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE xj_wechat_contact COMMENT='订阅提醒所需微信身份', ALGORITHM=INPLACE, LOCK=NONE;
