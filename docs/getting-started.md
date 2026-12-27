# 在本机运行小橘记一笔

[项目首页](../README.md) · [小程序接口](../server/docs/API.md) · [数据库字典](../server/deploy/el/data-dictionary.md)

只想看记账流程时，完成第一节就可以。云端功能需要自己的微信小程序、MySQL 和 Java 服务。

## 1. 运行微信小程序

在仓库根目录执行以下命令。Node.js 版本需为 22.12 或更新版本。

```bash
cd wechat
npm run setup
```

脚本只生成缺失的本机文件，重复执行会保留已有设置。

| 本机文件 | 填写内容 |
| --- | --- |
| `wechat/project.config.json` | 默认使用测试标识 `touristappid`。接入微信登录前，将 `appid` 换为自己的 AppID |
| `wechat/miniprogram/lib/site.js` | `apiBase` 和 `imageBase` 默认留空，使用本机账本和包内图标 |

在微信开发者工具中导入仓库内的 `wechat/`。项目配置已将小程序根目录指向 `miniprogram/`，首页为 `pages/main/index`。如果工具要求选择 AppID，使用自己的测试应用即可。

**不连接服务端也能验证的流程**

打开「我的 → 体验示例账本」，点底部「＋」选择支出、分类和金额，再点「完成」。回到明细查看本月支出，进入统计查看分类汇总。退出示例账本后，示例操作不会写入自己的日常账本。

### 可选的浏览器预览

在 `wechat/` 目录运行以下命令。

```bash
npm ci
npm run preview
```

双击仓库根目录下的 `小橘记一笔-功能预览.html`。预览页用本地数据模拟微信环境，适合检查页面、计算和交互。微信登录、支付和订阅仍需独立配置和真机验证。

## 2. 初始化独立的 MySQL 数据库

以下步骤以 MySQL 8.0.20 及以上版本、JDK 25 和 macOS 或 Linux 终端为例。各节的命令均从仓库根目录开始，除非另有说明。

**只在新环境运行一次。** [init.sql](../server/deploy/el/init.sql) 创建数据库 `ledger_demo` 和本机账户 `ledger_app`，并用相对路径读取 [schema.sql](../server/deploy/el/schema.sql)。若已存在同名库或用户，请先确认用途，切勿直接覆盖或强制继续。

```bash
cd server/deploy/el
mysql -u root -p < init.sql
```

MySQL 会显示自动生成的应用密码，将其保存到本机配置中。应用使用 `ledger_app` 连接数据库。可在当前目录核对数据库中的表和列注释。

```bash
mysql -u root -p ledger_demo < check-comments.sql
```

本版本共 29 张表、189 个字段。`xj_record` 每笔流水一行，金额以分存储。`xj_vip_plan` 保存套餐与售价，`xj_app_setting` 控制会员试用和新反馈。`import-once.sql` 和 `upgrade-*.sql` 面向特定的历史结构，首次安装无需执行。服务启动时会核对表结构。

## 3. 配置并启动 Java 服务

```bash
cd server
cp -n config/application.example.yml config/application.yml
chmod 600 config/application.yml
```

在本机 `server/config/application.yml` 中按实际情况填写下列值。示例文件中的空值需要补齐后再启动。

| 字段 | 用途 |
| --- | --- |
| `DB_URL`、`DB_USERNAME`、`DB_PASSWORD` | 使用独立库的 JDBC 地址、应用账户和刚生成的密码 |
| `WX_APP_ID` | 与小程序工程中的 AppID 相同 |
| `WX_APP_SECRET` | 只填在服务端，用于兑换微信一次性登录凭证 |

继续在 `server/` 目录执行。Maven Wrapper 首次构建会下载 Maven 和依赖。

```bash
./mvnw -B -ntp package
java -jar target/ledger-1.5.1.jar
```

服务默认监听 `127.0.0.1:8080`。另开终端检查两个只读接口。

```bash
curl -i http://127.0.0.1:8080/api/v1/vip/plans
curl -i http://127.0.0.1:8080/api/v1/ledger
```

第一个请求应返回 `200` 和套餐列表。第二个请求未提供登录凭据，应返回 `401`。小程序和 Java 服务分别维护版本号，构建出的 JAR 文件名取自 [pom.xml](../server/pom.xml)。

## 4. 连接自己的服务

在本机文件 `wechat/miniprogram/lib/site.js` 中填写 `apiBase`，包含 `/api/v1`，末尾不加斜杠。根据测试环境选择地址。

| 环境 | 地址示例 |
| --- | --- |
| 同一台电脑上的开发工具，允许本机 HTTP 调试时 | `http://127.0.0.1:8080/api/v1` |
| 真机或线上环境 | `https://ledger.example.invalid/api/v1`，将示例域名换成自己的可访问域名 |

真机上的 `127.0.0.1` 指向手机本身。线上环境使用自己的 HTTPS 域名，在微信小程序的 `request` 合法域名中登记对应来源。反向代理需要保留完整的 `/api/v1/` 前缀。只把下面的片段放在已经配置好 HTTPS 的站点中，路径外的请求由站点原有规则处理。

```nginx
location ^~ /api/v1/ {
    client_max_body_size 8m;
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

重新编译小程序，退出示例账本，在「我的 → 云端同步」主动开启同步。可在两台测试设备上用同一账号登录，新增一笔支出，并在另一台拉取核对。两端离线修改同一笔后，再进入「查看对比」逐笔处理冲突。详见[同步规则](../server/docs/API.md#逐笔增量同步)。

## 5. 可选能力

- **会员与订单**　套餐由数据库返回。支付开关默认关闭。只有在应用具备相应业务权限、完成商户和回调配置后，才启用所需功能。支付通知路径为 `/api/v1/wechat-pay/notify`。私钥文件应放在项目目录之外。
- **订阅提醒**　默认关闭。启用前配置自己的订阅模板和 `WX_CONTACT_KEY`。后者是独立的 32 字节随机密钥经 Base64 编码后的值，用于加密保存提醒所需的微信身份。
- **意见反馈**　支持提交、本人会话列表、连续补充、已有回复和已读位置。仓库不包含客服工作台，独立部署后不会自动产生客服回复。
- **高清插画**　默认使用随包资源。需要按批次部署大图时，参考[图片构建与发布](../wechat/tools/images/README.md)。

## 6. 开发验证

```bash
cd wechat
npm ci
npm test
npm run check:media
npm run test:preview
```

页面测试使用本机安装的 Chrome。`npm run assets` 会从 [artwork](../artwork) 重新生成包内图标，日常启动可直接使用已提供的成品。

```bash
cd server
./mvnw -B -ntp verify
```

普通 Maven 构建运行无需数据库的测试。在 macOS 上还可以运行临时 MySQL 联调，需准备本机 MySQL 安装目录、Python 3、Node.js、JDK 25 和 Chrome。先在 `wechat/` 完成 `npm ci` 和 `npm run preview`，然后从仓库根目录执行以下命令。

```bash
cd server
NODE_PATH="$PWD/../wechat/node_modules" XJ_BROWSER_IT=true python3 scripts/test_mysql.py
```

脚本默认从 `/usr/local/mysql/bin` 查找程序，可用 `MYSQL_HOME` 指定其他安装根目录。脚本使用临时数据目录和本机随机端口，微信登录与支付采用测试替身。退出时会等待本次 MySQL 进程结束，无法确认退出时保留目录和日志。

## 提交前检查

真实的项目配置、服务地址、密钥和证书只能留在本机。`.gitignore` 已排除本机配置、打包产物和常见凭据文件。提交前请检查 `git diff --cached --name-only` 和 `git diff --cached`，尤其留意新增的截图、账本数据、日志和文件路径。
