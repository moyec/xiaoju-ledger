// Compile the native WXML, then run exactly the same pages and book code in a small offline test host.
const fs = require('node:fs'),
  path = require('node:path')
const compiler = require('miniprogram-compiler')
const root = path.resolve(__dirname, '../miniprogram')
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8')
const files = JSON.parse(read('app.json')).pages
const wcc = compiler.wxmlToJs(root, { maxBuffer: 8 * 1024 * 1024 })
const wxss = compiler.wxssToJs(root, { maxBuffer: 8 * 1024 * 1024 })
if (!wxss.includes('app.wxss') || !files.every((f) => wxss.includes(f + '.wxss')))
  throw Error('WXSS compilation failed')
const modules = [
  'app',
  ...files,
  ...fs.readdirSync(path.join(root, 'lib')).map((f) => 'lib/' + f.replace('.js', '')),
]
const js = modules
  .map((k) => JSON.stringify(k) + ':function(module,require){\n' + read(k + '.js') + '\n}')
  .join(',\n')
const assets = {}
for (const file of fs.readdirSync(path.join(root, 'assets'))) {
  // 避免浏览器能读、本地扫码预览却看不到的图片进入交付包。
  if (/\.webp$/i.test(file)) throw Error('请先将本地 WebP 转为透明 PNG 再预览 ' + file)
  const mime = { '.png': 'png', '.jpg': 'jpeg', '.svg': 'svg+xml' }[path.extname(file)]
  if (!mime) continue
  assets['/assets/' + file] =
    'data:image/' + mime + ';base64,' + fs.readFileSync(path.join(root, 'assets', file)).toString('base64')
}
// 浏览器看不到小程序目录，预览构建时展开页面引用的共享 WXSS。
function pageStyle(file) {
  return read(file).replace(/@import\s+["']([^"']+\.wxss)["']\s*;/g, (_, src) =>
    read(path.join(path.dirname(file), src)))
}
const styles = Object.fromEntries(files.map((k) => [k, pageStyle(k + '.wxss')]))
const template = fs.readFileSync(path.join(__dirname, 'preview.html'), 'utf8')
const bundle =
  'const templates=(function(global){' +
  wcc +
  '})({}), definitions={' +
  js +
  '}, styles=' +
  JSON.stringify(styles) +
  ', base=' +
  JSON.stringify(read('app.wxss')) +
  ', images=' +
  JSON.stringify(assets)
const out = template.replace('/* APP_BUNDLE */', () => bundle.replace(/<\/script/gi, '<\\/script'))
fs.writeFileSync(path.join(root, '../../小橘记一笔-功能预览.html'), out)
console.log('已编译', files.length, '个原生页面和', Object.keys(assets).length, '个资源')
