#!/usr/bin/env bash
# 仅安装本次清单中的公开 WebP。保留旧版文件，不触碰业务配置、私钥或账本。
set -euo pipefail
cd "$(dirname "$0")"
root=/opt/xiaoju-static
if [[ ${1:-} == --test-root && $# == 2 && "$2" == /* && "$2" != "/" ]]; then
    root=$2
elif [[ $# -gt 0 ]]; then
    echo '使用 bash install.sh 安装图片' >&2
    exit 2
fi
sha256sum -c SHA256SUMS
dest="$root/public/xiaoju-images"
install -d -m 0755 "$root" "$root/public" "$dest"
# 拒绝覆盖已发布的同名不同内容文件。
for file in images/*.webp; do
    name=${file##*/}
    [[ "$name" =~ ^[a-z][a-z0-9-]{0,39}-[0-9a-f]{20}\.webp$ && -f "$file" && ! -L "$file" ]]
    grep -Fqx "$(sha256sum "$file")" SHA256SUMS
    if [[ -e "$dest/$name" || -L "$dest/$name" ]]; then
        [[ ! -L "$dest/$name" ]] && cmp -s "$file" "$dest/$name" || { echo "发现同名文件冲突 $name" >&2; exit 1; }
    else
        # 临时文件放在公开目录外。通过硬链接一次发布完整文件，避免客户端读到半张图。
        tmp=$(mktemp "$root/.new-image-XXXXXXXX")
        install -m 0644 "$file" "$tmp"
        ln "$tmp" "$dest/$name"
        unlink "$tmp"
    fi
done
if [[ ! -e "$root/xiaoju-images.conf" && ! -L "$root/xiaoju-images.conf" ]]; then
    install -m 0644 xiaoju-images.conf "$root/xiaoju-images.conf"
elif ! cmp -s "$root/xiaoju-images.conf" xiaoju-images.conf; then
    echo "已保留原配置，请核对 $root/xiaoju-images.conf" >&2
fi
echo "已安装图片至 ${dest}。首次使用请在 HTTPS server 中 include 配置并验证图片地址。"
