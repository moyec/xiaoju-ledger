// 直接验收编译后的「关于」页面，禁止测试访问线上接口。
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')
const { version } = require('../package.json')

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const p = await browser.newPage({
      isMobile: true, hasTouch: true, deviceScaleFactor: 2, viewport: { width: 390, height: 844 },
    })
    const errors = []
    p.setDefaultTimeout(4000)
    p.on('pageerror', (error) => errors.push(error.message))
    await p.route(/^https?:/, (route) => { errors.push('意外网络请求'); return route.abort() })
    const tap = (s) => p.locator(s).tap()
    const text = (s) => p.locator(s).innerText()
    const back = () => tap('.back-hit')
    const open = () => tap('.menu-item[data-key=about]')
    const book = () => p.evaluate(() => getApp().book)
    const file = pathToFileURL(resolve(__dirname, '../../小橘记一笔-功能预览.html')).href
    await p.goto(file + '#about')
    assert.equal(await text('.about-name'), '小橘记一笔')
    await back()
    assert.equal(await text('.main-title'), '我的')
    const original = await book()
    await open()
    assert.equal(await text('.about-version'), '版本 ' + version)
    assert.match(await text('#about-privacy'), /不会读取你的微信交易记录/)
    assert.match(await text('#about-sync'), /默认只保存在本机/)
    assert.match(await text('#about-vip'), /不会自动续费/)
    for (const [width,height] of [[320,568],[375,667],[360,720],[430,932],[390,844]]) {
      await p.setViewportSize({ width, height })
      await p.waitForFunction(w => dims.windowWidth === w, width)
      const issues = await p.evaluate(async () => {
        const problems = []
        const all = s => [...document.querySelectorAll(s)]
        await Promise.all(all('.about-screen img').map(img => img.decode()))
        const scroll = document.querySelector('#scroll')
        if (scroll.scrollWidth > scroll.clientWidth + 1) problems.push('页面横向溢出')
        const top = document.querySelector('.about-cat').getBoundingClientRect().top
        if (top < current().data.ui.head) problems.push('插画被导航遮挡')
        for (const node of all('.about-title,.about-line,.about-version')) {
          if (node.scrollWidth > node.clientWidth + 1) problems.push(node.innerText + ' 横向溢出')
          if (node.getBoundingClientRect().height > parseFloat(getComputedStyle(node).lineHeight) + 1)
            problems.push(node.innerText + ' 意外换行')
        }
        for (const node of all('.about-link')) {
          const rect = node.getBoundingClientRect()
          if (rect.height < 43.5 || rect.bottom > dims.safeArea.bottom) problems.push(node.innerText + ' 点击区域异常')
        }
        return problems
      })
      assert.deepEqual(issues, [], width + 'px ' + issues.join('、'))
      if (process.env.XJ_PREVIEW_DIR) {
        await p.screenshot({ path: resolve(process.env.XJ_PREVIEW_DIR, 'about-' + width + '.png') })
      }
    }
    for (const [page,title] of [['help','使用帮助'],['feedback','意见反馈']]) {
      await tap('.about-link[data-page=' + page + ']')
      assert.equal(await text('.nav-title'), title)
      await back()
      assert.equal(await text('.about-name'), '小橘记一笔')
    }
    await back()
    assert.equal(await text('.main-title'), '我的')
    assert.deepEqual(await book(), original)
    await tap('.end-demo')
    await tap('#popup .confirm')
    await tap('.tab[data-id=user]')
    await open()
    assert.equal(await p.evaluate(() => getApp().demo), true)
    assert.equal(await p.locator('.about-link[data-page=feedback]').count(), 0)
    await tap('.about-link[data-page=help]')
    assert.equal(await text('.help-demo'), '退出示例账本')
    assert.deepEqual(errors, [])
    console.log('关于页版本号、离线图标、5 种手机尺寸、帮助与反馈跳转、示例模式通过')
  } finally {
    await browser.close()
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
