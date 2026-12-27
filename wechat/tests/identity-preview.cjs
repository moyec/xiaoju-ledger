// 在本地预览中只替代服务器响应。四种屏宽都渲染真实 WXML、原图和页面逻辑。
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')
const dir = process.env.XJ_PREVIEW_DIR

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const p = await browser.newPage({ isMobile: true, hasTouch: true, deviceScaleFactor: 2,
      viewport: { width: 390, height: 844 } })
    const errors = []
    p.setDefaultTimeout(4000)
    p.on('pageerror', e => errors.push(e.message))
    await p.route(/^https?:/, route => { errors.push('意外网络请求'); return route.abort() })
    const first = s => p.locator(s).first()
    const tap = s => first(s).tap()
    const text = s => first(s).innerText()
    const count = s => p.locator(s).count()
    const back = () => tap('.back-hit')
    const tab = id => tap('.tab[data-id=' + id + ']')
    const ready = () => p.waitForFunction(() => !current().data.busy && !getApp().member.reading)
    const resize = async (width, height) => {
      await p.setViewportSize({ width, height })
      await p.waitForFunction(w => dims.windowWidth === w, width)
    }
    async function verifyLayout(label) {
      const issues = await p.evaluate(async () => {
        const one = s => document.querySelector(s)
        const box = s => one(s).getBoundingClientRect()
        const issues = []
        one('#scroll').scrollTop = 0
        await Promise.all([...document.querySelectorAll('#scroll img')].map(i => i.decode()))
        const card = box('.identity-card')
        if (one('#scroll').scrollWidth > innerWidth + 1) issues.push('页面太宽')
        for (const s of ['.avatar','.copy-no','.vip-badge','.edit-profile','.number-value','.identity-name']) {
          if (!one(s)) continue
          const b = box(s)
          if (b.left < card.left || b.right > card.right || b.bottom > card.bottom || b.top < card.top)
            issues.push(s + ' 超出资料卡')
        }
        for (const s of ['.vip-badge','.number-value','.member-title','.member-note','.member-entry','.identity-detail','.avatar-choice']) {
          if (one(s) && one(s).scrollWidth > one(s).clientWidth + 1) issues.push(s + ' 文字被截断')
        }
        if (one('.vip-badge') && box('.vip-badge').left <= box('.identity-name').right) issues.push('徽章压在昵称上')
        if (one('.edit-profile') && box('.identity-info').right > box('.edit-profile').left) issues.push('资料编辑入口重叠')
        if (one('.member-entry') && box('.member-entry').left < box('.member-copy').right) issues.push('会员按钮挤压正文')
        if (one('.number-value') && box('.number-value').right > box('.copy-no').left) issues.push('复制图标与编号重叠')
        return issues
      })
      assert.deepEqual(issues, [], label + ' ' + issues.join(','))
      if (dir && label) await p.screenshot({ path: resolve(dir, label + '.png') })
    }
    await p.goto(pathToFileURL(resolve(__dirname, '../../小橘记一笔-功能预览.html')).href)
    await p.addStyleTag({ content: '#toast{display:none}' })
    await tab('user')
    assert.equal(await count('.vip-badge'), 0)
    assert.equal(await count('.member-active'), 0)
    await p.evaluate(() => {
      const app = getApp()
      if (app.demo) app.toggleDemo()
      app.sync.pause()
      app.month = '2026-12'
      window.access = { active: false, expiresAt: 0, paused: false }
      window.account = { userNo: '10001', nickname: '橘子汽水', avatar: 'flower', revision: 1 }
      window.calls = []
      wx.setClipboardData = ({data}) => { window.copied = data }
      app.api.call = async (id, method, route) => {
        window.calls.push([id, method, route])
        if (id !== 'example' || method !== 'GET') throw Error('意外请求')
        if (route === '/feedback?recent=true') return { items: [], unread: false }
        if (route === '/profile') return { ...window.account }
        if (route === '/vip') return { ...window.access }
        throw Error('未知接口')
      }
      if (!app.update(b => {
        b.records = Array.from({ length: 56 }, (_, i) => ({
          kind: 'out', id: 'r' + i, method: 'p0', value: 1000, note: '', time: '11:30',
          cat: b.categories[i % 9].id, date: '2026-12-' + String(18 - i % 18).padStart(2, '0'),
        }))
      })) throw Error('无法创建示例记录')
      app.sync.pause()
      app.storage.setCloud({ accountId: 'example', revision: 1, dirty: false, pending: '', syncedAt: Date.now() })
      current().select('user')
    })
    const {expiry, until} = await p.evaluate(() => {
      const year = Math.max(2027, new Date().getFullYear() + 1)
      return { expiry: new Date(year, 11, 21, 22, 0).getTime(), until: year + '.12.21' }
    })
    for (const vip of [false, true]) {
      const label = vip ? 'vip' : 'regular'
      if (vip) await p.evaluate(end => {
        window.access = { active: true, paused: false, expiresAt: end }
        current().select('user')
      }, expiry)
      await ready()
      assert.equal(await text('.profile-name'), '橘子汽水')
      assert.equal(await text('.number-value'), 'XJ10001')
      assert.equal(await text('.menu-sync'), '已同步')
      assert.deepEqual(await p.locator('.metrics text').allTextContents(), ['18','56','9'])
      assert.equal(await count('.vip-badge'), Number(vip))
      assert.equal(await count('.member-active'), Number(vip))
      assert.equal(await text('.member-entry'), vip ? '我的权益' : '了解权益')
      assert.equal(await text('.member-note'), vip ? '有效期至 ' + until : '多账本 · 家庭共享 · 年度报告')
      await verifyLayout(label + '-mine')
      for (const [w,h] of [[320,568],[375,667],[430,932],[390,844]]) {
        await resize(w,h)
        await verifyLayout('')
      }
      await tap('.copy-no')
      assert.equal(await p.evaluate(() => window.copied), 'XJ10001')
      assert.equal(await count('.member-strip'), 1)
      await tap('.edit-profile')
      await ready()
      assert.equal(await text('.nav-title'), '个人信息')
      assert.equal(await count('.vip-badge'), Number(vip))
      assert.equal(await count('.edit-profile'), 0)
      assert.equal(await count('.avatar-choice'), 8)
      assert.equal(await text('.avatar-choice.picked'), '樱花手账')
      await verifyLayout(label + '-edit')
      await tap('.number-value')
      assert.equal(await p.evaluate(() => window.copied), 'XJ10001')
      for (const [w,h] of [[320,568],[375,667],[430,932],[390,844]]) {
        await resize(w,h)
        await verifyLayout('')
      }
      await back()
      await ready()
    }
    console.log('普通用户与会员的资料卡、编号、同步状态、会员入口、头像选择和四种屏宽通过')
    await p.evaluate(() => {
      window.account.nickname = '橘子汽水的记账小日记'
      window.account.revision++
      current().select('user')
    })
    await ready()
    for (const [w,h] of [[320,568],[355,660],[375,667],[430,932],[390,844]]) {
      await resize(w,h)
      await verifyLayout(w === 320 ? 'vip-small' : '')
      assert.equal(await count('.vip-badge'), 1)
      assert.equal(await first('.edit-profile text').isVisible(), w >= 355)
      assert.ok(await first('.identity-name').evaluate(n => n.scrollWidth > n.clientWidth))
    }
    await p.evaluate(() => {
      window.account.userNo = '18446744073709551615'
      window.account.revision++
      current().select('user')
    })
    await ready()
    await resize(320,568)
    await verifyLayout('')
    await tap('.copy-no')
    assert.equal(await p.evaluate(() => window.copied), 'XJ18446744073709551615')
    await tap('.avatar')
    await ready()
    await verifyLayout('')
    await tap('.avatar')
    await p.waitForFunction(() => document.querySelector('#scroll').scrollTop > 0)
    await p.evaluate(() => wx.pageScrollTo({ scrollTop: 0 }))
    await tap('.identity-name')
    await p.waitForFunction(() => document.activeElement.matches('.nickname-input'))
    await first('.nickname-input').fill('正在编辑')
    await tap('.avatar-choice[data-id=fish]')
    await p.evaluate(() => {
      current().onHide()
      window.access = {active:true,paused:true,expiresAt:Date.now()+60000}
      current().onShow()
    })
    await ready()
    assert.equal(await count('.vip-badge'), 0)
    assert.equal(await first('.nickname-input').inputValue(), '正在编辑')
    assert.equal(await text('.avatar-choice.picked'), '薄荷小鱼')
    await p.evaluate(() => {
      current().onHide()
      window.access = {active:true,paused:false,expiresAt:Date.now()+850}
      current().onShow()
    })
    await p.waitForSelector('.vip-badge')
    await p.waitForFunction(() => !current().data.vip)
    assert.equal(await count('.vip-badge'), 0)
    assert.equal(await first('.nickname-input').inputValue(), '正在编辑')
    assert.equal(await text('.avatar-choice.picked'), '薄荷小鱼')
    await back()
    await tap('#popup .confirm')
    await ready()
    assert.equal(await count('.member-active'), 0)
    await p.evaluate(() => {
      window.access = {active:false,paused:true,expiresAt:Date.now()+60000}
      current().select('user')
    })
    await ready()
    assert.equal(await text('.member-note'), '会员已暂停')
    assert.equal(await count('.vip-badge'), 0)
    assert.equal(await count('.foil'), 0)
    assert.ok(await p.evaluate(() => window.calls.every(([id,method,route]) =>
      id==='example' && method==='GET' && ['/vip','/profile','/feedback?recent=true'].includes(route))))
    assert.deepEqual(errors, [])
    console.log('昵称省略、20 位编号复制、头像定位、昵称聚焦、VIP 暂停与到期时编辑草稿保留通过')
  } finally {
    await browser.close()
  }
}
run().catch(e => { console.error(e); process.exitCode=1 })
