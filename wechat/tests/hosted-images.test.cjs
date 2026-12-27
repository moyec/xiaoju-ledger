require('../miniprogram/lib/site').imageBase = 'https://ledger.example.invalid/xiaoju-images/'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { activate, filename } = require('../tools/images/build.cjs')
const media = require('../miniprogram/lib/hosted-images')
const Art = require('../miniprogram/lib/artwork')
const base = 'https://ledger.example.invalid/xiaoju-images/'
// 网络资源单独使用一张 1 像素 WebP 测试数据，不依赖客户端包内图片格式。
const item = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ4v5XoP+BiOh/AAA=', 'base64')
const hash = createHash('sha256').update(item).digest('hex')

test('上线登记逐张核对类型和内容，拒绝重定向、失败响应和被替换的图片', async () => {
  const calls = []
  const success = async (url, options) => {
    calls.push(url)
    assert.equal(options.redirect, 'error')
    return new Response(item, { headers:{ 'Content-Type':'image/webp' } })
  }
  const data = { diary:hash }
  const file = filename('diary',hash)
  assert.deepEqual(await activate(data, success), { diary:file })
  assert.deepEqual(calls,[base+file])
  for (const [status, type, blob] of [[404,'image/webp',item], [200,'text/html',item], [200,'image/webp','wrong']]) {
    await assert.rejects(activate(data, async () => new Response(blob, { status, headers:{'Content-Type':type} })), /线上图片/)
  }
  await assert.rejects(activate(data, async () => { throw Error('连接失败') }), /连接失败/)
})

test('只从固定的静态域名显示清单中的合法文件，未知编号回退到本机', () => {
  assert.equal(Art.online('missing-image'), '')
  for (const path of ['../a.webp', 'https://other.invalid/a.webp', 'a.js', 'a.webp?t=1', 'x-a.webp']) {
    media.check = path
    assert.equal(Art.online('check'), '')
  }
  media.check = filename('check', hash)
  assert.equal(Art.online('check'), base + media.check)
  delete media.check
})

test('小橘小屋保留离线图，忽略过期回调，加载成功才切换，失败不循环重试', () => {
  let page
  global.Page = (options) => { page = {...options, data:structuredClone(options.data), setData(patch){ Object.assign(this.data,patch) }} }
  require('../miniprogram/pages/kitten/index.js')
  delete global.Page
  const src = base + filename('diary', hash)
  const event = (src) => ({currentTarget:{dataset:{src}}})
  assert.equal(page.data.hdReady, false)
  page.setData({hdSrc:src})
  page.imageLoaded(event('old'))
  assert.equal(page.data.hdReady, false)
  page.imageFailed(event('old'))
  assert.equal(page.data.hdSrc,src)
  page.imageLoaded(event(src))
  assert.equal(page.data.hdReady,true)
  page.imageFailed(event(src))
  assert.equal(page.data.hdSrc,'')
  assert.equal(page.data.hdReady,false)
  assert.equal(page.data.pet.art,'diary')
})
