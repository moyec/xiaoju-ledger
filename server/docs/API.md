# 接口与同步规则

小程序接口以 `/api/v1` 开头，使用 JSON。写请求请发送 `Content-Type: application/json` 和请求体长度。除登录、匿名查询套餐及使用独立验签的微信通知外，均需携带 `Authorization: Bearer <token>`。服务端从会话取得当前用户，再校验该用户对目标账本的访问权限。

| 方法 | 路径 | 作用 | 成功响应 |
| --- | --- | --- | --- |
| POST | `/auth/wechat` | 兑换一次性微信登录凭证 | 200，返回 `accountId` 和 `token` |
| DELETE | `/auth/session` | 撤销当前会话 | 204 |
| GET | `/profile` | 读取当前微信账号的个人资料 | 200，返回用户编号、昵称、内置头像代号和资料版本 |
| PUT | `/profile` | 按当前资料版本更新昵称和头像 | 200，返回保存后的资料 |
| GET | `/ledger` | 获取当前账号的最新账本 | 200，返回 `revision`、`mutationId` 和 `book` |
| PUT | `/ledger` | 按预期版本提交整本 | 200，返回新 `revision` 和本次 `mutationId` |
| GET | `/ledger/changes?since=7` | 取版本 7 之后的变更 | 200，返回最新版本与变更列表，或 `reset: true` |
| PUT | `/ledger/changes` | 提交变化的流水及设置 | 200，返回 `revision` 和 `mutationId` |

## 个人资料

仅从登录会话确定本人。读写不需要开启账本同步或开通会员，不会读取家庭账本或其他成员的资料。即使当前选择了家庭账本，也只修改个人信息。

`GET /profile` 响应示例

```json
{"userNo":"10001","nickname":"小橘同学","avatar":"diary","revision":0}
```

`userNo` 是原有 `xj_account.user_no` 的十进制字符串，前端显示和复制时加 `XJ` 前缀。未编辑的账号优先显示本人的日常账本历史昵称。头像代号限于 `diary`、`logo`、`pig`、`agent`、`fish`、`flower`、`sleep`、`crown`。

`PUT /profile` 请求示例

```json
{"nickname":"橘子汽水","avatar":"flower","revision":0}
```

昵称去除首尾空格后为 1 到 12 个字。请求不含用户编号、账号 ID 或图片文件。保存后资料版本加一，账本同步版本不变。资料版本落后时返回 HTTP 409 和 `PROFILE_CHANGED`，先重新读取，保留用户输入供核对。无登录态返回 401。

## 会员与定价

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/vip/plans` | 匿名请求，按配置顺序返回上架套餐，每次读取 MySQL，响应带 `Cache-Control: no-store` |
| GET | `/vip` | 有效状态 `active`、暂停状态 `paused`、试用资格、到期时间（毫秒）与免费额度 |
| POST | `/vip/trial` | 传空对象领取当前配置的试用期，默认 7 天。每个账号一次，`trialDays=0` 表示已关闭 |
| POST | `/vip/orders` | 提交 `planCode`、`quote`、`requestId`、`code`，返回订单快照和支付参数 |
| GET | `/vip/orders` | 当前账户最近 100 笔订单 |
| POST | `/vip/orders/{orderNo}/confirm` | 以空对象请求服务端核对微信交易，再刷新 `/vip` |
| POST | `/wechat-pay/notify` | 仅在商户模式开启时接收验签的支付与退款通知，成功返回 204 |

套餐响应包含 `paymentMethod`（`WECHAT_PAY`）、`paymentAvailable`、`verificationAvailable`、`iosAvailable`、`trialDays`、`plans`。每项包含编码 `code`、名称 `title`、自然月数 `months`、售价 `priceFen`、推荐标志 `recommended` 和报价标识 `quote`。客户端直接传回所选套餐的报价标识。货币单位为人民币分，界面按元显示。实际价格和上架状态取自 [数据字典](../deploy/el/data-dictionary.md) 中的 `xj_vip_plan`。

发起购买时以 `wx.login` 取得新的一次性 `code`。服务端核对微信身份，重新读取套餐并锁定本次订单的商品、金额和时长。请求不接受自填金额。相同订单的重试沿用 `requestId`，每次换码的 `code` 均重新获取。旧报价或下架返回 `409 PRICE_CHANGED`，此时丢弃原选购确认，重新拉取套餐并由用户决定。不得自动重试改价后的购买。

订单使用 `PENDING`、`PAID`、`CLOSED`、`REFUNDED`。前端支付完成回调只触发查单。会员按北京时间自然月顺延，不自动续费。服务端只有在启用相应能力、校验订单后才会变更权益。未启用购买时仍可获取套餐。

预下单成功时，`payment` 中仅有 `timeStamp`、`nonceStr`、`package`、`signType`（RSA）和 `paySign`。客户端经 `wx.requestPayment` 唤起收银台。订单的 `verifiable` 表示可在当前渠道核验，暂停新订单后 `verificationAvailable` 仍可为真。已结订单重试返回原单，`payment` 为空。

支付应答和通知按 `Wechatpay-Serial` 使用配置的公钥 ID 验签。仅启用 `wechat.merchant.certificate-transition` 时，还能使用对应序列号且在有效期内的微信支付平台证书。未知标识和错误签名均拒绝，签名失败时不会改用另一把密钥重试。微信支付通知使用独立的 APIv3 验签，消息上限 64 KiB，要求时间戳与服务器相差不超过 5 分钟。交易需匹配商户号、AppID、订单号、总额、币种和购买人。全额退款需要成功通知和查单两方面证据。小程序不调用通知接口。

## 账本、协作和提醒

| 方法 | 路径 | 作用或请求体 |
| --- | --- | --- |
| GET / POST | `/books` | 列出自己的和获邀的账本，创建用 `{"title":"旅行","kind":"private"}` 或 `family` |
| PUT | `/books/{id}` | 所有者修改 `title` |
| GET | `/books/{id}/access` | 当前账户仍可访问时返回 204，否则返回 403 和 `BOOK_ACCESS` |
| DELETE | `/books/{id}` | 创建者将个人或家庭账本移入回收站，撤销成员和邀请，返回 204 |
| GET | `/books/trash` | 仅返回本人创建且未过期的账本，含 `id, title, kind, generation, deletedAt, expiresAt` |
| POST | `/books/{id}/restore` | 传入空对象，恢复账本与历史版本，返回最新账本信息，不恢复任何成员或邀请 |
| GET | `/books/{id}/members` | 所有者查看家庭成员 |
| DELETE | `/books/{id}/members/{user}` | 所有者移除成员，或成员退出自己的共享关系 |
| POST / DELETE | `/books/{id}/invite` | 创建或撤销一次性邀请，重新生成后旧码失效，最多有效 24 小时 |
| POST | `/books/join` | 传入 `token` 和 `alias` 加入家庭账本，使用后原码失效 |
| GET / POST | `/books/{id}/history` | 所有者查看历史版本或手动留存，同一版本去重，每本最近 5 份 |
| GET | `/books/{id}/history/{checkpoint}` | 取得快照，经本机确认后按当前版本提交整本恢复 |
| GET | `/reports/compare?from=2026-01&to=2026-12` | 会员查看有权限的各正式账本的总收入、净支出和笔数，最长 12 个月 |
| GET / DELETE | `/reminder` | 查看或取消最近一次微信提醒 |
| POST | `/reminder` | 取得订阅同意后提交 `code`、`time`、`templateId`、`receiptId`，按北京时间 HH:mm 安排一次发送 |

日常账本固定保留。创建额外账本需要会员，家庭成员受邀后可免费参与。创建人会员到期后附加账本变为只读，仍可退出、移除成员、删除和恢复。历史快照不能直接作为普通账本访问。

### 删除、恢复和旧请求

- `/ledger` 和 `/ledger/changes` 可附加 `book=<账本 ID>`。省略时操作本人的日常账本。所有指定账本的请求（含 `/books/{id}` 及其子路径）附加当前 `generation`。零可省略。读取或加入账本时保存返回的 `generation`。
- 每次恢复使 `generation` 加一，独立于同步版本 `revision`。如 `GET /api/v1/ledger/changes?since=7&book=<账本 ID>&generation=1`。旧请求只能被拒绝，客户端要重新选择并获取新版本。按账户、账本、恢复次数隔离本机缓存，避免旧离线数据重新写入。
- 删除后账本从普通列表、跨账本报告和自动入账中排除。成员立即失去云端权限，邀请作废。前台使用附加账本时约每 15 秒检查权限，切回前台或恢复网络也会检查。网络故障不会被视为撤权。恢复家庭账本后须重新邀请。
- 服务端按 MySQL 的 UTC 时间计算 30 天，接口时间为 Unix 毫秒。到期不再可见或可恢复，清理任务每 5 分钟分批删除，单批最多 50 本，账本及其历史版本在同一事务内处理。默认账本删除返回 400，无访问权返回 403，过期、已恢复或非本人的恢复请求返回 404。

## 意见反馈

小程序使用当前登录账户的 Bearer 凭据，和会员、家庭账本权限相互独立。接口前缀为 `/api/v1`。正文最多 500 字，请求号为 8 至 64 位字母、数字、短横线或下划线。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/feedback` | 新建会话，传 `{"requestId":"client_001","category":"idea","content":"希望增加周报"}`。类型可用 `issue`、`idea`、`other` |
| GET | `/feedback?recent=true` | 按最新消息倒序查询本人会话，每页 15 条。返回 `items`、`nextBefore`、`total`、`unread` 和 `accepting` |
| GET | `/feedback/{id}/messages` | 按时间升序返回最新一页最多 40 条消息。可带 `?before=123` 向前翻页 |
| POST | `/feedback/{id}/messages` | 传 `{"requestId":"ask_0002","content":"还能按月筛选吗？"}`。本人发送后会话回到 `PENDING`，包括已解决的会话 |
| POST | `/feedback/{id}/read` | 传 `{"messageId":456}`，仅本人可更新，已读游标只前进 |

会话字段包括 `id`、`category`、`content`、`createdAt`、`reply`、`repliedAt`、`state`、`lastMessageId`、`messageCount`、`lastContent`、`lastAt`、`speaker`、`unread`、`resolvedAt`。时间为 Unix 毫秒。`reply` 仅表示最近一次公开回复，完整会话由 `item`、`messages` 和 `nextBefore` 组成。消息只含 `id`、`speaker`（`USER` 或 `STAFF`）、`content` 和 `createdAt`。公开版提供用户侧会话读写，发送者由登录会话确定。回复来自已有消息，不包含代用户回复的工具。

翻页时将上一页的 `nextBefore` 作为 `before` 参数，为 0 表示到末页。`GET /feedback?recent=true` 使用最新消息编号作为游标，`GET /feedback` 使用会话编号。同一会话内用相同请求号和内容重试只会追加一次，复用请求号但修改内容会返回 409 和 `FEEDBACK_CHANGED`。访问其他账户的会话返回 404。关闭新反馈后新建会话返回 409 和 `FEEDBACK_CLOSED`，已有会话仍可继续补充。

## 逐笔增量同步

首次上传和换机使用整本接口。已建立共同版本后，客户端提交相对上次同步成功版本的差异，连续修改只发最后结果。以下请求在原位置修改 `r1` 的备注。

```json
{
  "expectedRevision": 7,
  "mutationId": "phone_000008",
  "upserts": [{
    "index": -1,
    "entry": {"id":"r1","date":"2026-12-16","time":"12:30","kind":"out","cat":"food","method":"p0","value":3200,"note":"午饭和饮料"}
  }],
  "deletes": [],
  "settings": null
}
```

- `upserts` 每项携带完整单笔账单。编辑时 `index` 为 -1，新增或恢复时为最终列表下标，从 0 开始，按递增顺序提交。删除只提交 `deletes` 中的账单 ID。一次请求内同一 ID 只能出现一次。
- `settings` 一般为 `null`。昵称、金额显示、分类、收付款方式或预算有变化时，提交含 `name`、`hide`、`categories`、`wallets`、`budgets` 以及现有 `extras` 的完整设置对象。该对象不含流水。
- 每次提交最多变更 500 笔。服务端校验归属和内容，锁定账本并核对预期版本。普通增删改按编号查询相关流水。修改分类引用和在列表中间恢复时，服务端还会核对已有账单。版本、业务数据、回执和变更索引一起提交或回滚。
- 同步回执以账本和请求 ID 隔离。相同请求再次发送会返回原版本，复用编号但内容不同返回 409。变更索引只记录每笔最后一次变化的版本，已删除的流水只保留编号。

另一台设备读取 `GET /api/v1/ledger/changes?since=7` 时，服务端在同一数据库快照中读取变更。以下为一笔删除的独立示例。

```json
{
  "from": 7, "revision": 8, "mutationId": "phone_000009", "firstMutationId": "phone_000009",
  "reset": false, "upserts": [], "deletes": ["r1"], "settings": null
}
```

下行 `upserts` 包含变动过且当前仍存在的账单，按最终下标升序返回。先移除 `deletes` 和 `upserts` 里的全部 ID，再把后者按下标插入。设置未变时不传设置内容。版本未变化时列表为空。`firstMutationId` 表示基准版本之后的首次提交，用来判断断网前的上传是否成功。

每个账本保留最近 256 次连续增量提交。首次连接、整本替换、历史不足、拉取超过 500 笔时需要完整基准。收到 `reset: true` 后重新请求整本，本机有未同步修改时先核对。整本导入、现有记录整体重排或本机累计差异超过 500 笔时使用整本提交。原整本接口仍可使用，完整提交成功会清除该账本的增量历史。

表结构和各字段说明见[数据库字典](../deploy/el/data-dictionary.md)。

## 登录

```json
{ "code": "<wx.login 返回的一次性 code>" }
```

服务端只使用微信返回的 OpenID 识别账户。绑定时对 AppID 和 OpenID 的组合取摘要，客户端拿到随机账户编号。每台设备可持有独立会话，令牌有效期 12 小时。数据库只保存令牌摘要，客户端只在内存持有令牌。返回 401 时重新换码一次，确认账号一致再重试。仅订阅提醒需要另存加密的 OpenID。购买时用新的登录码核对身份，查单和发货使用已验签交易中的付款人信息。

## 写入账本

初次 GET 返回 `{"revision":0,"mutationId":null,"book":null}`。首次 PUT 的 `expectedRevision` 为 0，之后使用最近成功读取或确认的云端版本。下面是一份可以通过校验的小账本。

```json
{
  "expectedRevision": 0,
  "mutationId": "local_00000001",
  "book": {
    "version": 1,
    "name": "小橘同学",
    "hide": false,
    "categories": [
      {"id": "food", "name": "餐饮", "icon": "food", "kind": "out", "enabled": true},
      {"id": "salary", "name": "工资", "icon": "salary", "kind": "in", "enabled": true}
    ],
    "wallets": [{"id": "p0", "name": "微信支付", "enabled": true, "icon": "wxpay"}],
    "records": [
      {"id": "r1", "date": "2026-12-16", "time": "12:30", "kind": "out", "cat": "food", "method": "p0", "value": 3200, "note": "午饭"}
    ],
    "budgets": {"2026-12": {"total": 500000, "parts": {"food": 200000}}}
  }
}
```

- `book.version` 是备份格式版本，`revision` 是服务端并发控制版本，两者独立。
- 金额使用整数分，单项范围为 1 到 9,999,999,999。日期按用户当地日历保存，年份为 1900 到 2199。时间采用 24 小时制。
- 分类与支付方式可以停用，历史引用仍须有效。收入、支出和支付方式各需保留至少一个可用选项。分类预算限于支出类，合计不超过该月总额。
- 支付方式的 `icon` 对应 `xj_wallet.icon`。可选 `wxpay`、`alipay`、`debit`、`cash`、`credit`、`purse`、`envelope`、`savings`、`bank`、`voucher`、`scan`、`coin`。旧数据可省略，客户端按名称、内置编号和账户类型匹配。小程序 1.5.2 起第九枚图标 `bank` 绘制为抖音。银行卡仍用 `debit`，资产账户的 `type=bank` 仍表示银行账户。
- 编辑名称或图标保留原 ID。已有的内置支付方式 `p0` 至 `p3` 可排序、编辑、停用，服务端拒绝删除。移除有引用的自建项时，客户端在同次提交中替换关联账单、分类预算、模板、周期规则和账户流水的引用。服务端校验最终账本，非法引用将整次回滚。
- 迁移分类时只能选择同一收支类型，分类预算逐月合并。合并支付方式时累加期初金额，保留每笔流水金额和日期，禁止产生自转账，信用还款的收款方必须是信用账户。退款始终跟随原账单。
- `mutationId` 为 8 至 64 个字母、数字、下划线或短横线。每次新编辑生成新编号，重试复用相同编号。
- 账户、会话和同步状态都不会进入账本备份。

### 扩展设置

`book.extras` 和增量的 `settings.extras` 同构。旧备份没有扩展可省略该属性。使用扩展后需带齐下列六项，空列表与零值有效。原有记录增量不改设置时继续使用 `settings: null`。

```json
{
  "templates": [], "rules": [], "assets": [],
  "movements": [], "refunds": [], "goal": 0
}
```

- 快捷模板包含 `id, title, kind, cat, method, value, note`。周期规则追加 `period, start, next, auto, paused`，周期为 `day / week / month / year`。按首期日期处理月底与闰年，自动生成的账单编号由规则编号和日期确定。
- 账户属性包含 `id, type, initial`，关联原收付款方式，类型为 `cash / bank / credit / other`，期初允许负值。转账、还款和调账包含 `id, type, src, dest, date, value, note`，类型为 `transfer / repay / adjust`。调账来源为空字符串，金额带正负号。
- 退款包含 `id, record, date, value, note`。退款日不能早于原支出日，累计退款不得超过原金额。预算和报告按原消费月抵减，账户余额在退款日回补。储蓄目标 `goal` 为整数分，零表示未设置。
- 以上内容分别存入六张业务表，增量写入时只变更有差异的行。备份不含会员、订单、邀请码或微信身份。

## 离线与冲突

1. 小程序先把本地账本分块写好，再更新唯一的索引。该索引包含同步版本和待提交编号。用户未开启同步、进入示例或读取本地失败时，不自动上传。
2. 新设备没有本地索引时直接接收已有云端账本。旧设备首次开启时，若两端都有内容且不一致，先由用户确认。
3. 日常编辑会合并短时间内的连续操作。服务端用账本和预期版本做条件更新。并发时仅有一方能写入，另一方收到 409 后读取最新版本。
4. 成功回执丢失时，客户端通过云端的提交编号核对本次结果。若此时又记了新账，新的本机快照仍会继续上传。服务端只对相同编号、相同版本、相同内容的原请求重试返回原回执。
5. 本机、云端与共同基准做三方比较。不同账单、不同月份的预算及不同设置项可以合并。同一笔改成不同内容或一边删除另一边编辑时，用户选择冲突项，其余修改保留。确认前核对本机标识与云端版本，编辑表单打开时暂缓替换。

## 错误处理

失败响应采用 `{"code":"REVISION_CONFLICT","message":"云端账本已变更，请核对两个版本"}` 这类格式。

| HTTP 状态 | 含义 | 客户端行为 |
| --- | --- | --- |
| 400 | 登录凭证、账本格式或业务数据无效 | 获取新凭证或修正字段 |
| 401 | 会话无效、已退出或过期 | 重新登录并核对账户 |
| 403 | 账本访问权已撤销或会员权益不足 | 检查 `BOOK_ACCESS` 或 `VIP_REQUIRED` |
| 404 | 无可恢复的该账本或反馈记录不存在 | 刷新回收站或本人反馈列表 |
| 409 | 账本版本冲突、试用已领取、价格调整、反馈内容变更 | 核对最新账本、权益、报价或反馈记录 |
| 411、413 | 缺失请求长度或请求过大 | 检查代理和请求体，POST 上限 4 KiB，PUT 上限 8 MiB |
| 503 | 购买或订阅功能关闭、微信渠道未就绪 | 隐藏不可用操作或稍后重试 |
| 500、502 | 内部错误或微信服务暂时不可用 | 保留本机数据并稍后重试 |
