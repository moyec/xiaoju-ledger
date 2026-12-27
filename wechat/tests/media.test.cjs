const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { crc32 } = require('node:zlib')
const { inventory, verify, limit } = require('../tools/media-budget.cjs')
const { choices } = require('../miniprogram/lib/wallet-icons')
const { icons } = require('../miniprogram/lib/book')
const root = path.resolve(__dirname, '../miniprogram')

// 解压后的源码包无需安装图片处理库即可确认 PNG 格式、数据完整性和透明背景。
function readGraphic(file) {
  const b = fs.readFileSync(path.join(root, 'assets', file))
  assert.equal(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', file)
  const chunks = new Map()
  for (let start = 8; start < b.length;) {
    const end = start + 8 + b.readUInt32BE(start)
    const tag = b.toString('ascii', start + 4, start + 8)
    assert.ok(end + 4 <= b.length, file + ' 数据不完整')
    assert.equal(b.readUInt32BE(end), crc32(b.subarray(start + 4, end)), file + ' ' + tag)
    chunks.set(tag, b.subarray(start + 8, end))
    start = end + 4
  }
  const info = chunks.get('IHDR')
  assert.ok(info && chunks.has('IDAT') && chunks.has('IEND'), file)
  assert.ok(info[9] === 6 || (info[9] === 3 && chunks.get('tRNS')?.includes(0)), '缺少透明背景 ' + file)
  return {width: info.readUInt32BE(0), height: info.readUInt32BE(4)}
}

test('开发、预览和上传保留动态引用的本地图片，包内不依赖 WebP 解码', () => {
  const config = require('../project.config.json')
  assert.equal(path.resolve(__dirname, '..', config.miniprogramRoot), root)
  assert.equal(config.setting.ignoreUploadUnusedFiles, false)
  assert.equal(config.setting.ignoreDevUnusedFiles, false)
  assert.ok(config.packOptions.include.some(item => item.type === 'folder' && item.value === 'assets'))
  assert.deepEqual(inventory().list.filter(f => /\.webp$/i.test(f.file)), [])
  for (const file of fs.readdirSync(root, {recursive:true}).filter(f=>/\.(?:wxml|wxss|js)$/.test(f))) {
    const source = fs.readFileSync(path.join(root,file),'utf8')
    assert.doesNotMatch(source, /\/assets\/[^"'\n]*\.webp\b/i, file)
  }
})

test('包内透明图片兼顾实际显示尺寸，分类、支付、装扮、底栏与静态路径全部可用', () => {
  const files = new Set(fs.readdirSync(path.join(root, 'assets')).filter((f) => f.endsWith('.png')))
  for (const file of files) {
    const { width, height } = readGraphic(file)
    assert.ok(width >= 96 && height > 0, file)
  }
  const min = (name, width) => {
    assert.ok(files.has(name + '.png'), name)
    assert.ok(readGraphic(name + '.png').width >= width, name)
  }
  for (const name of icons) min(name, 168)
  for (const { id } of choices) min('pay-' + id, 128)
  min('pay-bank', 144)
  min('agent', 260)
  min('diary', 404)
  min('receipt', 512)
  for (const name of ['crown','sleep','fish','flower','logo','diary','pig','receipt']) min(name, 300)
  for (const name of ['ledger','ledgerOn','chart','chartOn','calendar','budgetOn','user','userOn']) min(name, 96)
  const crown = fs.readFileSync(path.join(root, 'assets', 'vip-crown.svg'), 'utf8')
  assert.match(crown, /<svg .*viewBox="0 0 28 26"/)
  assert.doesNotMatch(crown, /<script|href=|<foreignObject|<image/i)
  const wave = fs.readFileSync(path.join(root, 'assets', 'vip-wave.svg'), 'utf8')
  assert.match(wave, /<path /)
  assert.doesNotMatch(wave, /<script|href=|<foreignObject|<image/i)
  files.add('vip-crown.svg')
  files.add('vip-wave.svg')
  for (const file of fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.wxml'))) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    for (const [,name] of source.matchAll(/src="\/assets\/([^"]+)"/g)) {
      assert.match(name, /\.(png|svg)$/, file + ' 不能依赖手机无法解码的本地格式')
      if (!name.includes('{{')) assert.ok(files.has(name), file + ' 引用了缺失的文件 ' + name)
    }
  }
})

test('媒体按合计大小核算，超过上限时显示大文件，重新构建会扣除被替换文件', () => {
  const before = inventory()
  const spare = limit - before.total
  const atLimit = inventory(root, new Map([['pages/a.png', spare]]))
  assert.equal(atLimit.total, limit)
  assert.doesNotThrow(() => verify(atLimit))
  const over = inventory(root, new Map([['pages/big.jpg', 120000], ['pages/music.MP3', 80001]]))
  assert.throws(() => verify(over), /pages\/big.jpg[\s\S]*music.MP3/)
  const first = before.list[0]
  const replaced = inventory(root, new Map([[first.file, 1234]]))
  assert.equal(replaced.total, before.total - first.bytes + 1234)
})

test('报告中的每种支付方式都显示对应图标，旧备份自动匹配，分类不带支付图标前缀', () => {
  const book = require('../miniprogram/lib/book').empty()
  const report = require('../miniprogram/lib/report')
  book.wallets = choices.map(({ id, name }, i) => ({ id:'m' + i, icon:id, name, enabled:true }))
  delete book.wallets[0].icon
  book.records = book.wallets.map(({ id }, i) => ({
    id:'r' + i, date:'2026-12-03', kind:'out', time:'09:00', cat:'coffee', method:id, value:1000-i, note:'',
  }))
  const view = report.summarize(book, '2026-12')
  assert.deepEqual(view.wallets.map((w) => w.icon), choices.map((w) => 'pay-' + w.id))
  assert.equal(view.categories[0].icon,'coffee')
  for (const row of [...view.wallets, ...view.categories]) readGraphic(row.icon + '.png')
})
