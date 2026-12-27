// 仅供端到端测试使用。向编译后的小程序提供本机微信替身，请求只允许发到 JUnit 指定端口。
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')

module.exports = async function compiledPhone({ browser, base, user, errors, traffic = [], dir }) {
  assert.match(base,/^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/)
  const p = await browser.newPage({
    isMobile: true, hasTouch: true, deviceScaleFactor: 2, viewport: { width: 390, height: 844 },
  })
  p.on('pageerror', (error) => errors.push(error.message))
  p.setDefaultTimeout(5000)
  await p.route(/^https?:/, (route) => route.abort())
  await p.exposeFunction('requestLocal', async ({ url, method, header, data }) => {
    assert.equal(new URL(url).origin, new URL(base).origin)
    assert.ok(url.startsWith(base + '/'))
    traffic.push({ method, url: url.slice(base.length), user })
    const http = await fetch(url, { method, headers: header, body: data ? JSON.stringify(data) : undefined })
    return { statusCode: http.status, data: http.status === 204 ? null : await http.json() }
  })
  await p.goto(pathToFileURL(resolve(__dirname, '../../../../小橘记一笔-功能预览.html')).href)
  await p.addStyleTag({ content: '#toast{opacity:0}' })
  await p.evaluate(({ user, base }) => {
    const app = getApp()
    if (app.demo) app.toggleDemo()
    wx.login = (o) => o.success({ code: user })
    wx.request = ({ url, method, header, data, success, fail }) => {
      window.requestLocal({ url, method, header, data }).then(success, () => fail({}))
    }
    wx.getDeviceInfo = () => ({ platform: 'android' })
    wx.requestPayment = (o) => {
      window.payCalls = (window.payCalls || 0) + 1
      if (!/^prepay_id=wx[a-f0-9]{32}$/.test(o.package) || o.signType !== 'RSA' ||
          !/^\d{10}$/.test(o.timeStamp) || !o.nonceStr || o.paySign.length !== 344 ||
          Object.keys(o).sort().join(',') !== 'fail,nonceStr,package,paySign,signType,success,timeStamp') {
        throw Error('微信支付调起参数不完整')
      }
      window.signedOrder = o.package.slice('prepay_id=wx'.length)
      o.success({ errMsg: 'requestPayment:ok' })
    }
    wx.requestSubscribeMessage = (o) => o.success({ [o.tmplIds[0]]: 'accept' })
    app.base = base
    app.api = load('lib/api')(wx, base)
    app.storage = app.mainStorage = load('lib/storage')(wx, base)
    app.sync = new (load('lib/sync'))(app, app.api)
    app.member = new (load('lib/member').Member)(app.api, wx)
    current().refresh()
  }, { user, base })
  const tap = (selector) => p.locator(selector).first().tap()
  const hit = (name) => tap('[data-hit="' + name + '"]')
  const tab = (name) => tap('.tab[data-id="' + name + '"]')
  const menu = (name) => tap('.menu-item[data-key="' + name + '"]')
  const ok = () => tap('#popup .confirm')
  const back = () => tap('.back-hit')
  const ready = () => p.waitForFunction(() => !current().data.busy && !getApp().sync.busy)
  const capture = async (name) => {
    await p.evaluate(() => { document.querySelector('#scroll').scrollTop = 0 })
    if (dir) await p.screenshot({ path: resolve(dir, name + '.png') })
  }
  return { p, tap, hit, tab, menu, ok, back, ready, capture }
}
