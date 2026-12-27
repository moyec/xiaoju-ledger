# 小橘记一笔 · 数据字典

由 [schema.sql](schema.sql) 生成，共 29 张表、189 个字段。在 Navicat 中选择业务库并执行 [check-comments.sql](check-comments.sql) 可查看实际定义。

## 读表要点

- 账户对应微信身份。每人有一个日常账本，其 ID 等于账户 ID。其他个人账本、家庭账本和快照各自拥有独立 ID。
- `xj_ledger.account_id`、原有账本明细和同步表的同名字段均为账本 ID，指向 `xj_book_space.id`。登录会话、会员表和成员表中的 `account_id` 则是用户账户 ID。
- `xj_account.user_no` 是小程序展示的用户编号。昵称、头像和资料版本按账号保存，与账本同步版本相互独立。
- 个人附加账本和家庭账本删除后保留 30 天，成员关系和邀请码立即撤销。恢复次数用于隔离旧设备的同步请求。
- [意见反馈](../../docs/API.md#意见反馈) 按登录账户保存，独立于账本。`xj_feedback_message` 按消息编号记录连续对话。
- 收支流水按笔保存在 `xj_record`。退款抵减原支出，账户余额在退款日回补。转账、还款和调账独立保存。
- 金额均为人民币整数分。日期按账单日历记录，服务端时间用 UTC，接口时间戳为毫秒。周期任务按北京时间执行。
- 会员价格配置 使用 `xj_vip_plan`，历史订单保留交易时的价格与时长。
- [初始化脚本](init.sql) 仅供新建独立空库使用，不能用于覆盖已有数据。

## xj_account · 微信用户账户

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | CHAR(36) | 否 | 主键 | 账户 ID（UUID） |
| `identity_hash` | CHAR(64) | 否 |  | 微信身份摘要（SHA-256） |
| `created_at` | TIMESTAMP(3) | 否 |  | 账户创建时间 |
| `user_no` | BIGINT UNSIGNED | 否 |  | 用户编号 |
| `nickname` | VARCHAR(12) | 是 |  | 个人昵称 |
| `avatar` | VARCHAR(16) | 否 |  | 内置头像代号 |
| `profile_revision` | BIGINT UNSIGNED | 否 |  | 个人资料版本 |

## xj_session · 微信登录会话

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `token_hash` | CHAR(64) | 否 | 主键 | 登录令牌摘要（SHA-256） |
| `account_id` | CHAR(36) | 否 |  | 所属账户 ID |
| `expires_at` | TIMESTAMP(3) | 否 |  | 会话到期时间 |

外键 `account_id` → `xj_account(id)`

## xj_book_space · 账本与归属

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `owner_id` | CHAR(36) | 否 |  | 创建人账户 ID |
| `title` | VARCHAR(16) | 否 |  | 账本名称 |
| `kind` | VARCHAR(8) | 否 |  | 类型（main 默认、private 个人、family 共享、history 快照） |
| `source_id` | CHAR(36) | 是 |  | 快照来源账本 ID |
| `source_rev` | BIGINT UNSIGNED | 是 |  | 快照来源版本 |
| `created_at` | TIMESTAMP(3) | 否 |  | 创建时间 |
| `deleted_at` | DATETIME(3) | 是 |  | 移入回收站时间（UTC） |
| `generation` | INT UNSIGNED | 否 |  | 账本恢复次数 |

外键 `owner_id` → `xj_account(id)`

## xj_book_member · 家庭账本成员

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `book_id` | CHAR(36) | 否 | 主键 | 共享账本 ID |
| `account_id` | CHAR(36) | 否 | 主键 | 成员账户 ID |
| `alias` | VARCHAR(12) | 否 |  | 成员昵称 |
| `joined_at` | TIMESTAMP(3) | 否 |  | 加入时间 |

外键 `book_id` → `xj_book_space(id)`

外键 `account_id` → `xj_account(id)`

## xj_book_invite · 家庭账本邀请

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `token_hash` | CHAR(64) | 否 | 主键 | 一次性邀请码摘要 |
| `book_id` | CHAR(36) | 否 |  | 共享账本 ID |
| `expires_at` | TIMESTAMP(3) | 否 |  | 过期时间 |

外键 `book_id` → `xj_book_space(id)`

## xj_ledger · 账本基本信息

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `revision` | BIGINT UNSIGNED | 否 |  | 账本同步版本号 |
| `mutation_id` | VARCHAR(64) | 否 |  | 最近成功提交的请求 ID |
| `book_version` | TINYINT UNSIGNED | 否 |  | 账本格式版本号 |
| `nickname` | VARCHAR(12) | 否 |  | 用户昵称 |
| `hide_amount` | BOOLEAN | 否 |  | 隐藏金额（0 显示，1 隐藏） |
| `updated_at` | TIMESTAMP(3) | 否 |  | 账本最后更新时间 |

外键 `account_id` → `xj_book_space(id)`

## xj_category · 收支分类

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `category_id` | VARCHAR(48) | 否 | 主键 | 分类 ID |
| `name` | VARCHAR(8) | 否 |  | 分类名称 |
| `icon` | VARCHAR(16) | 否 |  | 分类图标名称 |
| `kind` | VARCHAR(3) | 否 |  | 收支类型（in 收入，out 支出） |
| `enabled` | BOOLEAN | 否 |  | 启用状态（0 停用，1 启用） |
| `sort_order` | INT UNSIGNED | 否 |  | 显示顺序（升序） |

外键 `account_id` → `xj_ledger(account_id)`

## xj_wallet · 收付款方式

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `wallet_id` | VARCHAR(48) | 否 | 主键 | 收付款方式 ID |
| `name` | VARCHAR(8) | 否 |  | 收付款方式名称 |
| `icon` | VARCHAR(24) | 是 |  | 支付图标编码（空值用默认图标） |
| `enabled` | BOOLEAN | 否 |  | 启用状态（0 停用，1 启用） |
| `sort_order` | INT UNSIGNED | 否 |  | 显示顺序（升序） |

外键 `account_id` → `xj_ledger(account_id)`

## xj_record · 收支流水（每笔一行）

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `record_id` | VARCHAR(48) | 否 | 主键 | 账单 ID |
| `record_date` | DATE | 否 |  | 记账日期 |
| `record_time` | TIME | 否 |  | 记账时间（HH:mm） |
| `kind` | VARCHAR(3) | 否 |  | 收支类型（in 收入，out 支出） |
| `category_id` | VARCHAR(48) | 否 |  | 分类 ID |
| `wallet_id` | VARCHAR(48) | 否 |  | 收付款方式 ID |
| `amount_fen` | BIGINT UNSIGNED | 否 |  | 收支金额（分） |
| `note` | VARCHAR(80) | 否 |  | 账单备注 |
| `sort_order` | BIGINT UNSIGNED | 否 |  | 显示顺序（降序） |

## xj_budget · 月度总预算

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `budget_month` | CHAR(7) | 否 | 主键 | 预算月份（YYYY-MM） |
| `total_fen` | BIGINT UNSIGNED | 否 |  | 月总预算（分） |

外键 `account_id` → `xj_ledger(account_id)`

## xj_budget_part · 月度分类预算

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `budget_month` | CHAR(7) | 否 | 主键 | 预算月份（YYYY-MM） |
| `category_id` | VARCHAR(48) | 否 | 主键 | 支出分类 ID |
| `amount_fen` | BIGINT UNSIGNED | 否 |  | 分类预算金额（分） |

## xj_sync_commit · 增量同步回执

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `revision` | BIGINT UNSIGNED | 否 | 主键 | 提交后的同步版本号 |
| `mutation_id` | VARCHAR(64) | 否 |  | 客户端请求 ID |
| `payload_hash` | CHAR(64) | 否 |  | 请求摘要（SHA-256） |
| `settings_changed` | BOOLEAN | 否 |  | 设置是否变更（0 否，1 是） |

外键 `account_id` → `xj_ledger(account_id)`

## xj_record_change · 账单变更索引

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `record_id` | VARCHAR(48) | 否 | 主键 | 变更的账单 ID |
| `revision` | BIGINT UNSIGNED | 否 |  | 账单最近变更版本号 |

## xj_vip_plan · 会员套餐与售价

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `code` | VARCHAR(32) | 否 | 主键 | 套餐编码 |
| `title` | VARCHAR(16) | 否 |  | 套餐名称 |
| `months` | SMALLINT UNSIGNED | 否 |  | 会员月数 |
| `price_fen` | INT UNSIGNED | 否 |  | 售价（分） |
| `product_id` | VARCHAR(64) | 否 |  | 内部商品编码 |
| `recommended` | BOOLEAN | 否 |  | 是否推荐 |
| `sort_order` | INT | 否 |  | 显示顺序（升序） |
| `enabled` | BOOLEAN | 否 |  | 是否上架 |
| `updated_at` | TIMESTAMP(3) | 否 |  | 修改时间 |

## xj_vip_member · 会员有效期

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 会员账户 ID |
| `trial_at` | TIMESTAMP(3) | 是 |  | 首次试用时间 |
| `expires_at` | DATETIME(3) | 是 |  | 权益截止时间（UTC） |
| `paused` | BOOLEAN | 否 |  | 是否暂停会员权益 |

外键 `account_id` → `xj_account(id)`

## xj_vip_order · 会员购买订单

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `order_no` | CHAR(32) | 否 | 主键 | 商户订单号 |
| `account_id` | CHAR(36) | 否 |  | 购买人账户 ID |
| `request_id` | VARCHAR(64) | 否 |  | 幂等请求号 |
| `plan_code` | VARCHAR(32) | 否 |  | 套餐编码 |
| `title` | VARCHAR(16) | 否 |  | 下单时套餐名称 |
| `months` | SMALLINT UNSIGNED | 否 |  | 下单时会员月数 |
| `amount_fen` | INT UNSIGNED | 否 |  | 应付金额（分） |
| `product_id` | VARCHAR(64) | 否 |  | 下单时商品编码 |
| `environment` | TINYINT UNSIGNED | 否 |  | 支付渠道（2 微信商户、0 旧正式、1 旧沙箱） |
| `state` | VARCHAR(12) | 否 |  | 状态（PENDING 待付、PAID 已付、CLOSED 关闭、REFUNDED 已退） |
| `trade_no` | VARCHAR(64) | 是 |  | 微信订单号 |
| `delivered` | BOOLEAN | 否 |  | 是否完成权益交付及所需上报 |
| `created_at` | TIMESTAMP(3) | 否 |  | 下单时间 |
| `paid_at` | TIMESTAMP(3) | 是 |  | 首次确认支付时间 |
| `checked_at` | TIMESTAMP(3) | 是 |  | 最近查单时间 |
| `shipped_at` | DATETIME(3) | 是 |  | 实际完成发货上报时间 |

外键 `account_id` → `xj_account(id)`

## xj_vip_refund · 会员支付退款通知

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `wx_refund_id` | VARCHAR(64) | 否 | 主键 | 微信退款单号 |
| `merchant_refund_id` | VARCHAR(64) | 否 |  | 商户退款单号 |
| `order_no` | CHAR(32) | 否 |  | 原商户订单号 |
| `trade_no` | VARCHAR(64) | 否 |  | 原微信订单号 |
| `refund_fen` | INT UNSIGNED | 否 |  | 本次退款金额（分） |
| `received_at` | TIMESTAMP(3) | 否 |  | 收到成功通知的时间 |

外键 `order_no` → `xj_vip_order(order_no)`

## xj_vip_record · 会员权益变动

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | BIGINT UNSIGNED | 否 | 主键 | 变动序号 |
| `account_id` | CHAR(36) | 否 |  | 会员账户 ID |
| `order_no` | CHAR(32) | 是 |  | 关联订单号 |
| `action` | VARCHAR(12) | 否 |  | 变动类型（试用、购买或退款） |
| `occurred_at` | DATETIME(3) | 否 |  | 变动时间（UTC） |
| `valid_until` | DATETIME(3) | 否 |  | 变动后截止时间（UTC） |
外键 `account_id` → `xj_account(id)`

外键 `order_no` → `xj_vip_order(order_no)`

## xj_wechat_contact · 订阅提醒所需微信身份

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 账户 ID |
| `encrypted_id` | VARBINARY(256) | 否 |  | 加密的微信 OpenID |

外键 `account_id` → `xj_account(id)`

## xj_reminder · 一次性微信记账提醒

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `account_id` | CHAR(36) | 否 | 主键 | 账户 ID |
| `time_text` | CHAR(5) | 否 |  | 提醒时间（北京时间 HH:mm） |
| `due_at` | DATETIME(3) | 否 |  | 本次提醒时间（UTC） |
| `state` | VARCHAR(12) | 否 |  | 状态（WAITING 待发、SENDING 发送中、SENT 已发、FAILED 失败） |
| `receipt_id` | VARCHAR(64) | 否 |  | 本次订阅请求号 |

外键 `account_id` → `xj_account(id)`

## xj_book_goal · 账本储蓄目标

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `book_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `goal_fen` | BIGINT UNSIGNED | 否 |  | 储蓄目标（分，0 表示未设置） |

外键 `book_id` → `xj_ledger(account_id)`

## xj_template · 快捷记账模板

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `book_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `item_id` | VARCHAR(48) | 否 | 主键 | 编号 |
| `title` | VARCHAR(16) | 否 |  | 名称 |
| `kind` | VARCHAR(3) | 否 |  | 类型（in 收入、out 支出） |
| `category_id` | VARCHAR(48) | 否 |  | 分类 ID |
| `wallet_id` | VARCHAR(48) | 否 |  | 收付款方式 ID |
| `amount_fen` | BIGINT UNSIGNED | 否 |  | 金额（分） |
| `note` | VARCHAR(80) | 否 |  | 备注 |
| `sort_order` | INT UNSIGNED | 否 |  | 显示顺序（升序） |

外键 `book_id` → `xj_ledger(account_id)`

## xj_cycle · 周期记账规则

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `book_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `item_id` | VARCHAR(48) | 否 | 主键 | 编号 |
| `title` | VARCHAR(16) | 否 |  | 名称 |
| `kind` | VARCHAR(3) | 否 |  | 类型（in 收入、out 支出） |
| `category_id` | VARCHAR(48) | 否 |  | 分类 ID |
| `wallet_id` | VARCHAR(48) | 否 |  | 收付款方式 ID |
| `amount_fen` | BIGINT UNSIGNED | 否 |  | 金额（分） |
| `note` | VARCHAR(80) | 否 |  | 备注 |
| `frequency` | VARCHAR(8) | 否 |  | 周期（日、周、月、年） |
| `start_date` | DATE | 否 |  | 首期日期 |
| `next_date` | DATE | 否 |  | 下次执行日期 |
| `auto_post` | BOOLEAN | 否 |  | 是否自动记账 |
| `paused` | BOOLEAN | 否 |  | 是否暂停 |
| `sort_order` | INT UNSIGNED | 否 |  | 显示顺序（升序） |

外键 `book_id` → `xj_ledger(account_id)`

## xj_asset · 资产账户

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `book_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `wallet_id` | VARCHAR(48) | 否 | 主键 | 收付款方式 ID |
| `asset_type` | VARCHAR(8) | 否 |  | 类型（现金、银行、信用、其他） |
| `opening_fen` | BIGINT | 否 |  | 期初余额（分） |
| `sort_order` | INT UNSIGNED | 否 |  | 显示顺序（升序） |

外键 `book_id` → `xj_ledger(account_id)`

## xj_movement · 账户内部流水

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `book_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `item_id` | VARCHAR(48) | 否 | 主键 | 流水 ID |
| `move_type` | VARCHAR(8) | 否 |  | 类型（转账、还款、调账） |
| `source_id` | VARCHAR(48) | 否 |  | 转出账户 ID（调账留空） |
| `target_id` | VARCHAR(48) | 否 |  | 转入账户 ID |
| `move_date` | DATE | 否 |  | 发生日期 |
| `amount_fen` | BIGINT | 否 |  | 变动金额（分） |
| `note` | VARCHAR(80) | 否 |  | 备注 |
| `sort_order` | INT UNSIGNED | 否 |  | 显示顺序（升序） |

外键 `book_id` → `xj_ledger(account_id)`

## xj_refund · 支出退款

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `book_id` | CHAR(36) | 否 | 主键 | 账本 ID |
| `item_id` | VARCHAR(48) | 否 | 主键 | 退款 ID |
| `record_id` | VARCHAR(48) | 否 |  | 原支出账单 ID |
| `refund_date` | DATE | 否 |  | 退款日期 |
| `amount_fen` | BIGINT UNSIGNED | 否 |  | 退款金额（分） |
| `note` | VARCHAR(80) | 否 |  | 备注 |
| `sort_order` | INT UNSIGNED | 否 |  | 显示顺序（升序） |

外键 `book_id, record_id` → `xj_record(account_id, record_id)`

外键 `book_id` → `xj_ledger(account_id)`

## xj_feedback · 用户反馈会话

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | BIGINT UNSIGNED | 否 | 主键 | 反馈编号 |
| `account_id` | CHAR(36) | 否 |  | 提交人账户 ID |
| `request_id` | VARCHAR(64) | 否 |  | 提交请求号（防重复） |
| `category` | VARCHAR(12) | 否 |  | 类型（issue 问题、idea 建议、other 其他） |
| `content` | VARCHAR(500) | 否 |  | 反馈内容 |
| `created_at` | DATETIME(3) | 否 |  | 提交时间（UTC） |
| `reply` | VARCHAR(500) | 是 |  | 最新公开回复 |
| `replied_at` | DATETIME(3) | 是 |  | 回复时间（UTC） |
| `state` | VARCHAR(12) | 否 |  | 会话状态（PENDING 待回复、ANSWERED 已回复、RESOLVED 已解决） |
| `last_message_id` | BIGINT UNSIGNED | 是 |  | 最新消息编号 |
| `message_count` | INT UNSIGNED | 否 |  | 对话消息数 |
| `read_message_id` | BIGINT UNSIGNED | 否 |  | 用户已读消息位置 |
| `resolved_at` | DATETIME(3) | 是 |  | 解决时间 |

外键 `account_id` → `xj_account(id)`

## xj_app_setting · 会员与反馈设置

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | TINYINT UNSIGNED | 否 | 主键 | 全局配置编号 |
| `trial_days` | SMALLINT UNSIGNED | 否 |  | 试用天数 |
| `trial_enabled` | BOOLEAN | 否 |  | 允许新用户试用 |
| `feedback_enabled` | BOOLEAN | 否 |  | 允许新建反馈 |

## xj_feedback_message · 反馈会话消息

| 字段 | 类型 | 可空 | 键 | 含义 |
| --- | --- | --- | --- | --- |
| `id` | BIGINT UNSIGNED | 否 | 主键 | 消息编号 |
| `feedback_id` | BIGINT UNSIGNED | 否 |  | 反馈编号 |
| `speaker` | VARCHAR(8) | 否 |  | 来源（USER 用户、STAFF 客服） |
| `author` | VARCHAR(48) | 否 |  | 发送者内部标识 |
| `request_id` | VARCHAR(64) | 否 |  | 发送请求号 |
| `content` | VARCHAR(500) | 否 |  | 消息正文 |
| `created_at` | DATETIME(3) | 否 |  | 发送时间 |

外键 `feedback_id` → `xj_feedback(id)`
