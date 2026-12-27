// 仅处理 public.json 中点名的公开插画。输出目录与小程序、服务端配置完全分开。
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const root = path.resolve(__dirname, '../../..')
const master = path.join(root, 'artwork')
const output = path.join(root, '图片发布')
const client = path.resolve(__dirname, '../../miniprogram/lib/hosted-images.js')
const source = require('./public.json')
const digest = (data) => createHash('sha256').update(data).digest('hex')
const namePattern = /^[a-z][a-z0-9-]{0,39}$/
const { imageBase: base } = require('../../miniprogram/lib/site')
const filename = (id, hash) => id + '-' + hash.slice(0, 20) + '.webp'

function readManifest(file) {
  const entries = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw Error('图片清单无效')
  for (const [id, hash] of Object.entries(entries)) {
    if (!namePattern.test(id) || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
      throw Error('图片编号或内容指纹无效')
    }
  }
  return entries
}

async function build(previous) {
  const sharp = require('sharp')
  const images = {}, deltas = new Map()
  const realMaster = fs.realpathSync(master)
  for (const [id, relative] of Object.entries(source)) {
    if (!namePattern.test(id) || typeof relative !== 'string' || !/\.(png|jpe?g|webp)$/i.test(relative)) {
      throw Error('请核对图片清单 ' + id)
    }
    const file = fs.realpathSync(path.resolve(master, relative))
    if (!file.startsWith(realMaster + path.sep) || !fs.statSync(file).isFile()) throw Error('仅接受高清素材内的图片')
    // 从原图编码一次，默认不携带 EXIF 和拍摄地点。
    const data = await sharp(file, {limitInputPixels: 40000000}).rotate()
      .resize({width: 1440, height: 1440, fit: 'inside', withoutEnlargement: true})
      .webp({ quality: 93, alphaQuality: 98, effort: 6 }).toBuffer()
    const hash = images[id] = digest(data)
    if (previous[id] !== hash) deltas.set('images/' + filename(id, hash), data)
  }
  if (!deltas.size) {
    console.log('图片没有新增或内容变更，无需上传。')
    return
  }
  const parts = new Map(deltas)
  parts.set('manifest.json', Buffer.from(JSON.stringify(images, null, 2) + '\n'))
  for (const file of ['install.sh', 'xiaoju-images.conf', 'README.md']) {
    parts.set(file, fs.readFileSync(path.join(__dirname, file)))
  }
  const checks = Array.from(parts, ([name, data]) => digest(data) + '  ' + name + '\n').join('')
  const name = 'xiaoju-images-' + digest(checks).slice(0, 12)
  const dir = path.join(output, name)
  const tar = name + '.tar.gz'
  fs.mkdirSync(path.join(dir, 'images'), { recursive: true })
  parts.set('SHA256SUMS', Buffer.from(checks))
  for (const [file, data] of parts) {
    const target = path.join(dir, file)
    if (fs.existsSync(target)) {
      if (!fs.readFileSync(target).equals(data)) throw Error('输出目录内容已改变 ' + file)
    } else fs.writeFileSync(target, data, {flag:'wx'})
  }
  // 使用显式清单打包，避免把同目录中后来出现的私人文件传上服务器。
  if (!fs.existsSync(path.join(output, tar))) {
    execFileSync('tar', ['-czf', tar, ...Array.from(parts.keys(), (file) => name + '/' + file)],
      {cwd:output, env:{...process.env, COPYFILE_DISABLE:'1'}})
  }
  console.log('仅含本次变更的 ' + deltas.size + ' 张图片，共登记 ' + Object.keys(images).length + ' 张')
  console.log('图片包', path.join(output, tar))
  console.log('完整清单', path.join(dir, 'manifest.json'))
  console.log('首张图片', base + Array.from(deltas.keys())[0].slice('images/'.length))
}

// 下载检查仅由发布人主动执行，不在小程序启动时进行。全部通过才切换本机清单。
async function activate(images, request = fetch) {
  if (!base || !base.startsWith('https://') || !base.endsWith('/')) throw Error('请先在 site.js 配置以 / 结尾的 HTTPS 图片地址')
  const files = {}
  for (const [id, hash] of Object.entries(images)) {
    const file = filename(id, hash)
    const response = await request(base + file, { redirect:'error', signal:AbortSignal.timeout(15000) })
    if (!response.ok || !/^image\/webp\b/i.test(response.headers.get('content-type') || '') ||
        digest(Buffer.from(await response.arrayBuffer())) !== hash) {
      throw Error('线上图片与清单不一致，保留当前配置 ' + file)
    }
    files[id] = file
  }
  return files
}

function writeClient(files) {
  const text = '// 仅登记已部署的公开图片。空表时所有页面离线可用，启动时不拉取网络图片。\n' +
    '// 由 npm run images:use 或 npm run images:offline 更新。\n' +
    'module.exports = ' + JSON.stringify(files, null, 2) + '\n'
  fs.writeFileSync(client, text)
  console.log('已登记 ' + Object.keys(files).length + ' 个独立图片地址。请重新编译小程序确认。')
}

async function run(args) {
  if (args.length === 0) return build({})
  if (args[0] === '--offline' && args.length === 1) return writeClient({})
  if (args.length === 2 && args[0] === '--previous') return build(readManifest(args[1]))
  if (args.length === 2 && args[0] === '--use') return writeClient(await activate(readManifest(args[1])))
  throw Error('使用 images:build [-- --previous 旧清单]、images:use -- 新清单 或 images:offline')
}
if (require.main === module) run(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1 })
module.exports = { activate, readManifest, filename }
