// 对编译后的「我的 → 使用帮助」做离线检查，示例切换只使用浏览器临时数据。
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { retention } = require('../miniprogram/lib/recovery')
const dir = process.env.XJ_PREVIEW_DIR

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const p = await browser.newPage({
      isMobile: true, hasTouch: true, deviceScaleFactor: 2, viewport: { width: 390, height: 844 },
    })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.route(/^https?:/, (route) => { errors.push('意外网络请求'); return route.abort() })
    p.setDefaultTimeout(4000)
    const file = pathToFileURL(resolve(__dirname, '../../小橘记一笔-功能预览.html')).href
    const tap = (s) => p.locator(s).tap()
    const text = (s) => p.locator(s).innerText()
    const count = (s) => p.locator(s).count()
    const open = async () => {
      await tap('.tab[data-id=user]')
      await tap('.menu-item[data-key=help]')
      assert.equal(await text('.nav-title'), '使用帮助')
      assert.equal(await count('.help-question'), 12)
      assert.equal(await count('.help-answer'), 1)
      assert.equal(await count('#help-record .help-step'), 3)
    }
    const top = () => p.evaluate(() => { document.querySelector('#scroll').scrollTop = 0 })
    const snap = async (name) => {
      if (dir) await p.screenshot({ path: resolve(dir, name + '.png') })
    }
    const checkLayout = async () => {
      const problems = await p.evaluate(async () => {
        const problems = []
        await Promise.all([...document.querySelectorAll('#scroll img')].map((img) => img.decode()))
        const scroll = document.querySelector('#scroll')
        if (scroll.scrollWidth > scroll.clientWidth + 1) problems.push('页面横向溢出')
        for (const node of document.querySelectorAll('.help-question,.help-demo,.help-all,.help-feedback'))
          if (node.getBoundingClientRect().height < 39.5) problems.push(node.innerText + ' 点击区域过小')
        const labels = document.querySelectorAll('.help-question .grow,.help-heading,.help-subtitle,.help-step .grow,.help-tip')
        for (const node of labels) {
          if (node.scrollWidth > node.clientWidth + 1) problems.push(node.innerText + ' 横向溢出')
          if (node.getBoundingClientRect().height < parseFloat(getComputedStyle(node).fontSize))
            problems.push(node.innerText + ' 高度不够')
        }
        return problems
      })
      assert.deepEqual(problems, [])
    }

    // 本地帮助直达链接可返回「我的」，实际入口也必须可达。
    await p.goto(file + '#help')
    assert.equal(await text('.nav-title'), '使用帮助')
    await tap('.back-hit')
    assert.equal(await text('.main-title'), '我的')
    assert.equal(await p.evaluate(() => getApp().update((b) => { b.name = '帮助测试' })), true)
    const original = await p.evaluate(() => getApp().book)
    await open()
    for (const [width, height] of [[320, 568], [375, 667], [430, 932], [390, 844]]) {
      await p.setViewportSize({ width, height })
      await p.waitForFunction((w) => dims.windowWidth === w, width)
      await top()
      await checkLayout()
      await snap('help-' + width)
      await tap('#help-backup .help-question')
      assert.equal(await count('.help-answer'), 2)
      const bounds = await p.evaluate(() => {
        const item = document.querySelector('#help-backup').getBoundingClientRect()
        const feedback = document.querySelector('.help-feedback').getBoundingClientRect()
        return { top: item.top, bottom: feedback.bottom, nav: current().data.ui.head, safe: dims.safeArea.bottom }
      })
      assert.ok(bounds.top >= bounds.nav && bounds.bottom <= bounds.safe, JSON.stringify(bounds))
      if (width === 320) await snap('help-small-backup')
      await top()
      await tap('.help-all')
      assert.equal(await count('.help-answer'), 12)
      assert.match(await text('#help-preferences .help-answer'), /默认支付方式/)
      assert.match(await text('#help-draft .help-answer'), /继续填写/)
      assert.match(await text('#help-find .help-answer'), /自选日期/)
      assert.match(await text('#help-conflict .help-answer'), /按选择合并/)
      assert.match(await text('#help-profile .help-tip'), /账单同步需单独开启/)
      assert.match(await text('#help-assets .help-tip'), /记账时可选/)
      assert.equal(await text('.help-all'), '全部收起')
      await checkLayout()
      await tap('.help-all')
      assert.equal(await count('.help-answer'), 0)
      await tap('#help-record .help-question')
    }

    await tap('#help-record .help-question')
    await tap('#help-restore .help-question')
    const recoveryTip = await text('#help-restore .help-tip')
    assert.ok(recoveryTip.includes(retention.days + ' 天') && recoveryTip.includes(retention.max + ' 笔'))
    await snap('help-restore')
    await tap('#help-restore .help-question')
    await tap('#help-budget .help-question')
    assert.match(await text('#help-budget .help-tip'), /80%/)
    await snap('help-budget')
    await tap('.help-all')
    await p.evaluate(() => { const s = document.querySelector('#scroll'); s.scrollTop = s.scrollHeight })
    await snap('help-end')
    const beforeFeedback = await p.evaluate(() => document.getElementById('scroll').scrollTop)
    await tap('.help-feedback')
    assert.equal(await text('.nav-title'), '意见反馈')
    await tap('.back-hit')
    assert.equal(await count('.help-answer'), 12)
    assert.equal(await p.evaluate(() => document.getElementById('scroll').scrollTop), beforeFeedback)
    await top()
    await tap('.help-demo')
    await tap('#popup button:first-child')
    assert.equal(await p.evaluate(() => getApp().demo), false)
    assert.deepEqual(await p.evaluate(() => getApp().book), original)
    assert.equal(await count('.help-answer'), 12)
    await tap('.help-demo')
    await tap('#popup .confirm')
    assert.equal(await p.evaluate(() => getApp().demo), true)
    assert.ok(await count('.record-row') > 0)
    await open()
    assert.equal(await text('.help-demo'), '退出示例账本')
    assert.equal(await count('.help-feedback'), 0)
    await checkLayout()
    await snap('help-demo')
    await tap('.help-all')
    assert.match(await text('#help-sync .help-tip'), /不会同步/)
    assert.match(await text('#help-profile .help-tip'), /退出示例/)
    assert.match(await text('#help-restore .help-tip'), /退出示例/)
    await tap('.help-demo')
    await tap('#popup button:first-child')
    assert.equal(await p.evaluate(() => getApp().demo), true)
    await tap('.help-demo')
    await tap('#popup .confirm')
    assert.deepEqual(await p.evaluate(() => getApp().book), original)
    assert.deepEqual(await p.evaluate(() => [getApp().demo, getApp().tab, getCurrentPages().length]), [false, 'ledger', 1])
    assert.deepEqual(errors, [])
    console.log('使用帮助的 12 个问题、4 种屏宽、展开与收起、底部滚动、反馈返回、示例切换与取消均通过')
  } finally {
    await browser.close()
  }
}
run().catch((e) => { console.error(e); process.exitCode = 1 })
