// 微信开发者工具的代码质量项统计包内媒体合计。以 200,000 字节作为更保守的上限。
const fs = require('node:fs')
const path = require('node:path')
const base = path.resolve(__dirname, '../miniprogram')
const limit = 200000
const media = /\.(?:png|apng|jpe?g|gif|svgz?|webp|avif|heic|bmp|ico|tiff?|mp3|aac|wav|m4a|flac|ogg|opus|amr|wma|mp4|mov|webm)$/i

function inventory(dir = base, replacements = new Map()) {
  const list = []
  function visit(folder) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name)
      if (entry.isDirectory()) visit(file)
      else if (media.test(entry.name)) {
        if (!entry.isFile()) throw Error('请用普通媒体文件，避免软链接导致打包内容不一致 ' + file)
        const name = path.relative(dir, file).split(path.sep).join('/')
        if (!replacements.has(name)) list.push({ file: name, bytes: fs.statSync(file).size })
      }
    }
  }
  visit(dir)
  for (const [file, bytes] of replacements) list.push({ file, bytes })
  list.sort((a, b) => b.bytes - a.bytes)
  return { list, total: list.reduce((n, item) => n + item.bytes, 0) }
}

function verify({ list, total } = inventory()) {
  if (total > limit) {
    const top = list.slice(0, 8).map((f) => '  ' + f.file + '  ' + f.bytes + ' B').join('\n')
    throw Error('包内媒体超出 ' + (total - limit) + ' 字节，请优化大图或将非必要资源放到静态服务器。\n' + top)
  }
  return list.length + ' 个媒体文件合计 ' + total + ' 字节，距离上限还有 ' + (limit - total) + ' 字节'
}

if (require.main === module) {
  try { console.log(verify()) } catch (e) { console.error(e.message); process.exitCode = 1 }
}
module.exports = { inventory, verify, limit }
