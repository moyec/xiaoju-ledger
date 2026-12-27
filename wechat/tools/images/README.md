# 小橘记一笔 · 分批发布图片

小程序默认使用本地图片。需要托管高清插画时，在 `wechat/` 下运行 `npm run setup`，再为本机的 `miniprogram/lib/site.js` 填写以 `/xiaoju-images/` 结尾的 HTTPS 地址（`imageBase`）。运行 `npm ci` 和 `npm run images:build` 生成静态图片包。

## 第一次部署

在 Mac 上把生成的 `xiaoju-images-*.tar.gz` 传到云服务器的个人目录。请保留同名文件夹内的 `manifest.json`，它记录了本次完整的图片清单。

在 CentOS 服务器终端中，将第一行换成实际包名。以下操作按批次解压到新目录，安装脚本会验证文件并保留同名旧图。

```bash
bundle="$HOME/xiaoju-images-替换为这次的编号.tar.gz"
batch=$(mktemp -d "$HOME/xiaoju-images.XXXXXXXX") &&
tar -xzf "$bundle" -C "$batch" &&
cd "$batch"/xiaoju-images-* &&
sudo bash install.sh
```

脚本仅安装图片和独立的配置片段。首次部署时，在自己的 HTTPS 站点配置中找到监听 443 的 `server { ... }`，把下面一行加在 `location /api/v1/` 外面，与它同级。保留现有证书路径和反向代理。

```nginx
include /opt/xiaoju-static/xiaoju-images.conf;
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

若服务器启用了 SELinux 且静态资源返回 403，检查 Nginx 错误日志和目录遍历权限。确认是文件上下文阻止访问时，用 `semanage fcontext` 为 `/opt/xiaoju-static(/.*)?` 设置类型 `httpd_sys_content_t`，然后执行 `sudo restorecon -RF /opt/xiaoju-static`。后续发布再次执行 restorecon。无需关闭 SELinux。

## 让小程序使用高清图

确认图片 URL 能在 HTTPS 下打开。以下命令在 Mac 的 `wechat/` 目录中执行，需要 Node.js 22.12 或更新版本。请将清单路径中的编号换为本次构建生成的编号。

```bash
npm run images:use -- ../图片发布/xiaoju-images-替换为这次的编号/manifest.json
npm run check:media
```

第一条命令核对完整清单中的每个公网 URL、图片类型和内容指纹，全部通过才更新本机 `miniprogram/lib/hosted-images.js`。在微信开发者工具中重新编译，验证「我的 → 小橘小屋」大图及断网显示，再按正常流程上传并提交审核。首页和记账图标仍在本机。可执行 `npm run images:offline` 恢复本地模式。两个命令都只改本地工程，不会上传或提审。

## 后续只发新增和改动的图片

1. 将新的公开原画放在工程的 `artwork/` 目录中，并在 `tools/images/public.json` 登记编号与相对路径。编号用小写英文字母开头，后续可用数字或连字符。只添加准备公开的图片。构建依赖用 `npm ci` 安装。
2. 第一次运行 `npm run images:build` 生成完整图片包。后续可用上一批已成功部署的完整清单生成增量包。

```bash
npm run images:build -- --previous ../图片发布/xiaoju-images-上一批编号/manifest.json
```

3. 只需上传新生成的图片包，重新执行解压和安装步骤。已有 Nginx 配置不变时无需重载。旧版本仍引用旧地址，请保留已发布文件。
4. 用新清单执行 `images:use`。现有插画通过同名编号自动匹配，新展示位置可调用 `lib/artwork.js` 的 `online(编号)` 获取地址，并提供本地占位。更改页面、功能或随代码发布的清单后，仍需整版提交微信审核。

图片目录位于 `/opt/xiaoju-static/public/xiaoju-images/`。Nginx 按文件名中的内容指纹区分版本，缓存一年。安装包、配置和清单不放进公开目录。
