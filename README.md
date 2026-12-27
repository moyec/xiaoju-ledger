<p align="center">
  <img src="artwork/PNG/diary.png" width="120" alt="小橘趴在账本上写字">
</p>

<h1 align="center">小橘记一笔</h1>

<p align="center"><strong>打开就能记，让记账这件事简单一点。</strong></p>
<p align="center">原生微信小程序 · Spring Boot · MyBatis · MySQL</p>
<p align="center">
  <a href="docs/getting-started.md">运行指南</a> ·
  <a href="server/docs/API.md">接口与同步规则</a> ·
  <a href="server/deploy/el/data-dictionary.md">数据字典</a>
</p>

一杯咖啡、一趟地铁，都可以先记在手机上。需要换设备或和家人一起记时，再连接自己的服务端。**本机记账无需登录，账单同步由用户单独开启。**

## 从记一笔到看懂这个月

两杯咖啡，每杯 ¥18。三个人平摊 ¥12 的配送费，再用一张 ¥5 的优惠券。点明细页的「＋」，直接输入 `18×2＋12÷3－5`，把算出的 **¥35** 记到咖啡分类。月底再从「统计」查看分类占比和支出趋势。

<p align="center">
  <a href="docs/images/home.png"><img src="docs/images/home.png" width="32%" alt="首页显示月收支、预算和每日明细"></a>
  <a href="docs/images/entry.png"><img src="docs/images/entry.png" width="32%" alt="用加减乘除计算消费金额"></a>
  <a href="docs/images/stats.png"><img src="docs/images/stats.png" width="32%" alt="按分类、趋势和排行查看支出"></a>
</p>
<p align="center"><sub>每日明细　 · 　算式记账　 · 　收支统计</sub></p>

## 预算、查账和换手机

预算 ¥5,000，已用 ¥3,280，还剩 **¥1,720**。想查咖啡花了多少，可以同时筛选日期、分类、支付方式和金额。如果两台设备都改了同一笔账，还可以逐笔对比，选好要保留的版本再合并。

<p align="center">
  <a href="docs/images/budget.png"><img src="docs/images/budget.png" width="32%" alt="总预算和各分类的使用进度"></a>
  <a href="docs/images/search.png"><img src="docs/images/search.png" width="32%" alt="按日期、金额、分类和支付方式筛选咖啡账单"></a>
  <a href="docs/images/sync.png"><img src="docs/images/sync.png" width="32%" alt="逐笔比对本机与云端的差异"></a>
</p>
<p align="center"><sub>分类预算　 · 　组合筛选　 · 　同步冲突对比</sub></p>

以上均为示例数据，点击截图可查看原图。

## 先试一笔

准备 Node.js 22.12 或更新版本。克隆项目后，在仓库根目录执行以下命令。

```bash
cd wechat
npm run setup
```

1. 在微信开发者工具中导入 **`wechat/`** 目录，保留生成的本机配置。先用测试身份体验即可。
2. 在「我的」底部点「体验示例账本」，试试「＋」记一笔，再去「统计」看变化。
3. 点「退出示例账本」回到自己的账本。示例数据与个人账本分开，退出后不会混入真实流水。

没有微信开发者工具时，在同一目录运行 `npm ci` 和 `npm run preview`，用浏览器打开仓库根目录生成的 `小橘记一笔-功能预览.html`。离线预览使用模拟的微信环境。

## 还可以做什么

| 场景 | 可用功能 |
| --- | --- |
| 日常记账 | 分类置顶、默认支付方式、补记、草稿恢复、快捷模板、周期记账 |
| 退款与资产 | 部分或全额退款、余额回补、账户转账、信用还款和余额调整 |
| 多人记账 | 独立日常账本、额外个人账本、家庭邀请与协作、30 天账本回收站 |
| 换机和备份 | JSON 备份与恢复、逐笔增量同步、冲突对比、历史快照 |
| 个人设置 | 内置头像与昵称、金额隐藏、储蓄目标、意见反馈和连续补充 |

部分功能需要连接服务端或拥有会员权益。示例账本可以体验部分会员页面。微信支付、发货上报和订阅提醒默认关闭。

## 代码怎么组织

| 目录 | 内容 |
| --- | --- |
| [wechat/miniprogram](wechat/miniprogram) | 22 个原生页面、账本计算、本机存储、同步与冲突处理 |
| [server](server) | JDK 25、Spring Boot 4、MyBatis 4 与 MySQL，小程序接口统一使用 `/api/v1` |
| [server/deploy/el](server/deploy/el) | 空库初始化脚本、表结构、中文数据字典及检查脚本 |
| [artwork](artwork) | 构建随包图标和可选高清插画所需的 PNG、SVG 素材 |
| [wechat/tests](wechat/tests) · [server/src/test](server/src/test) | 客户端单元测试、页面回归、数据库和双设备联调 |

**准备接入云端时**，请按[运行指南](docs/getting-started.md)创建独立数据库，配置自己的微信应用和服务器地址。仓库提供用户端与配套服务，反馈可提交、追问和查看已有回复，客服回复工具不随仓库提供。

请把真实 AppID、接口地址和服务端密钥保存在各自的本机配置中。提交前检查暂存区，不要上传证书、数据库备份或真实账单。部分界面图标使用 Lucide，见[图标许可](wechat/Lucide-LICENSE.txt)。
