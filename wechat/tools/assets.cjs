// 包内统一用透明 PNG，保留已能在真机正常显示的两枚 VIP 矢量装饰。
// WebP 仅用于按需部署的网络原画，首页和各列表离线时仍有图。
const fs = require('node:fs')
const { join } = require('node:path')
const { crc32 } = require('node:zlib')
const sharp = require('sharp')
const { choices } = require('../miniprogram/lib/wallet-icons')
const { icons } = require('../miniprogram/lib/book')
const { inventory, verify } = require('./media-budget.cjs')
const master = join(__dirname, '../../artwork')
const output = join(__dirname, '../miniprogram/assets')

const vector = [
  'back', 'backspace', 'bell', 'budgetOn', 'calendar', 'chart', 'chartOn', 'close', 'dates',
  'down', 'erase', 'export', 'eye', 'folder', 'grid', 'help', 'ledger', 'ledgerOn', 'paw',
  'pencil', 'phone', 'pie', 'rank', 'salary', 'search', 'trend', 'user', 'userOn', 'wallet', 'warn',
]
const sizes = { salary: 168, wallet: 168, bell: 108, dates: 104, folder: 118 }
const drawings = {
  diary: 404, logo: 320, pig: 352, receipt: 512,
  fish: 308, crown: 308, flower: 308, sleep: 308,
  ...Object.fromEntries(icons.filter((name) => !vector.includes(name)).map((name) => [name, 168])),
  ...Object.fromEntries(choices.filter(({ id }) => id !== 'bank').map(({ id }) => ['pay-' + id, 128])),
}

// 调色板量化会把全透明背景与极淡的边缘合并为约 1/255 的不透明度。
// 只校准 PNG 透明度表的端点，避免在浅色卡片上显出方形底色。保留半透明抗锯齿。
function transparentPalette(buffer) {
  for (let pos = 8; pos + 12 <= buffer.length;) {
    const next = pos + 12 + buffer.readUInt32BE(pos)
    if (buffer.toString('ascii', pos + 4, pos + 8) === 'tRNS') {
      for (let i = pos + 8; i < next - 4; i++) {
        if (buffer[i] <= 5) buffer[i] = 0
        else if (buffer[i] >= 250) buffer[i] = 255
      }
      buffer.writeUInt32BE(crc32(buffer.subarray(pos + 4, next - 4)), next - 4)
      return buffer
    }
    pos = next
  }
  throw Error('图标未保留透明通道，请检查原稿')
}

// 小图保持原像素宽度。线条用精细调色板，手绘插画不加抖动，避免大块色面产生噪点。
async function icon(input, width, palette = { colours: 16 }) {
  const png = await sharp(input).resize({ width, withoutEnlargement: true })
    .png({ palette: true, compressionLevel: 9, effort: 10, dither: 0, ...palette }).toBuffer()
  return transparentPalette(png)
}

async function build() {
  const result = new Map()
  for (const file of ['vip-crown.svg', 'vip-wave.svg']) {
    result.set(file, fs.readFileSync(join(master, 'SVG', file)))
  }
  for (const name of vector) {
    const input = join(master, 'SVG', name + '.svg')
    result.set(name + '.png', await icon(input, sizes[name] || 96, { quality: 90 }))
  }
  for (const [name, width] of Object.entries(drawings)) {
    const input = join(master, 'PNG', name + '.png')
    result.set(name + '.png', await icon(input, width))
  }

  // 保留第九个图标的旧编码。小图隐藏纸纹层，让音符的红青边和爪印更清晰。
  const mark = fs.readFileSync(join(master, 'SVG', 'pay-douyin.svg'), 'utf8')
    .replace('id="paper-grain"', 'id="paper-grain" display="none"')
  result.set('pay-bank.png', await icon(Buffer.from(mark), 144, { quality: 92 }))
  // 会话头像使用随包的成品，保留其像素和透明背景。
  result.set('agent.png', fs.readFileSync(join(master, 'PNG', 'agent.png')))

  // 写入前计入其他目录的图片和音频。校验失败时保留原有资源。
  const pending = new Map()
  for (const [file, data] of result) pending.set('assets/' + file, data.length)
  verify(inventory(undefined, pending))
  fs.mkdirSync(output, { recursive: true })
  for (const [file, data] of result) fs.writeFileSync(join(output, file), data)
  console.log(verify())
}
build().catch((e) => { console.error(e.message); process.exitCode = 1 })
