// End-to-end test of compiled WXML in the preview host. Uses a fresh, ephemeral Chromium profile.
const { chromium } = require('playwright')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')
const assert = require('node:assert/strict')
const fs = require('node:fs')
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const errors = []
  try {
    const p = await browser.newPage({
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      viewport: { width: 390, height: 844 },
    })
    p.on('pageerror', (e) => errors.push(String(e)))
    p.setDefaultTimeout(3200)
    const el = (s) => p.locator(s).first()
    const tap = (s) => el(s).tap()
    const text = (s) => el(s).innerText()
    const tab = (id) => tap('.tab[data-id="' + id + '"]')
    const key = (k) => tap('.key[data-key="' + k + '"]')
    const read = () => p.evaluate(() => JSON.parse(JSON.stringify(getApp().book)))
    const back = () => tap('.back-hit')
    const ok = () => tap('#popup .confirm')
    const menu = (k) => tap('.menu-item[data-key="' + k + '"]')
    const capture = async (name) => {
      if (process.env.XJ_PREVIEW_DIR) {
        await p.evaluate(() => { document.querySelector('#scroll').scrollTop = 0 })
        await p.waitForFunction(() => document.querySelector('#toast').hidden)
        await p.screenshot({ path: resolve(process.env.XJ_PREVIEW_DIR, name + '.png') })
      }
    }
    await p.goto(pathToFileURL(resolve(__dirname, '../../小橘记一笔-功能预览.html')).href)
    assert.equal(await text('.brand'), '小橘记一笔')
    // 预览器通常在 onLoad/onShow 后才画页面，另用编译过的模板检查第一次 setData 之前的路径。
    const pages = require('../miniprogram/app.json').pages
    const firstRender = await p.evaluate((routes) => {
      let checked = 0
      const invalid = []
      for (const route of routes) {
        const { data } = pageSource(route)
        const render = templates(route + '.wxml')
        const states = [data, {}]
        if (route === 'pages/main/index') {
          for (const tab of ['user', 'chart', 'budget']) states.push({ ...data, tab }, { tab })
        }
        function visit(node) {
          if (node?.tag === 'wx-image') {
            const src = node.attr.src
            if (!images[src]) invalid.push({ route, src })
            checked++
          }
          for (const child of node?.children || []) visit(child)
        }
        for (const state of states) visit(render(state))
      }
      return { checked, invalid }
    }, pages)
    assert.deepEqual(firstRender.invalid, [])
    assert.ok(firstRender.checked > 0)
    console.log(pages.length + ' 个页面的初始和空数据状态，' + firstRender.checked + ' 个图片路径均有效')
    const count = await p.evaluate(async () => {
      const local = Object.entries(images).filter(([path]) => path.startsWith('/assets/'))
      await Promise.all(local.map(async ([name, data]) => {
        const img = new Image()
        img.src = data
        try { await img.decode() } catch (error) { throw Error('无法解码 ' + name) }
        if (!img.naturalWidth || !img.naturalHeight) throw Error('图片尺寸无效 ' + name)
      }))
      return local.length
    })
    const expected = fs.readdirSync(resolve(__dirname, '../miniprogram/assets')).filter((f) => /\.(webp|png|jpg|svg)$/i.test(f))
    assert.equal(count, expected.length)
    console.log('浏览器已成功解码全部 ' + count + ' 张包内图片')
    assert.equal((await read()).records.length, 48)
    assert.match(await text('.hero-value'), /3,280.00/)
    await tap('.record-row')
    await tap('.primary')
    for (const k of ['2', '8']) await key(k)
    await tap('.finish')
    assert.match(await text('.bill-value'), /28.00/)
    await back()
    assert.match(await text('.hero-value'), /3,276.00/)
    await tab('budget')
    assert.match(await text('.hero-value'), /1,724.00/)
    await tab('chart')
    assert.match(await text('.donut-number'), /3,276.00/)
    await tap('.legend-row')
    assert.match(await text('.result'), /1,308.00/)
    await tap('.record-row')
    await tap('.remove')
    await tap('#popup button:first-child')
    assert.equal((await read()).records.length, 48)
    await tap('.remove')
    await ok()
    assert.equal((await read()).records.length, 47)
    await tap('.undo-bar [data-hit=undo]')
    assert.equal((await read()).records.length, 48)
    assert.equal(await p.evaluate(() => getApp().storage.recent().length), 0)
    await back()
    await tap('.demo-tag')
    await ok()
    assert.equal((await read()).records.length, 0)
    console.log('示例账本，编辑、取消、删除、分类筛选和隔离通过')
    await tab('plus')
    await tap('.finish')
    assert.match(await text('#toast'), /金额/)
    await tap('.category[data-id="coffee"]')
    await tap('.kinds [data-kind="out"]')
    assert.equal(await text('.category.selected text'), '咖啡')
    await tap('.category[data-id="food"]')
    for (const k of ['1', '2', '.', '3', '+', '2']) await key(k)
    await el('.note input').fill('测试午饭')
    await key('again')
    assert.equal((await read()).records[0].value, 1430)
    assert.equal(await el('.note input').inputValue(), '')
    await tap('.kinds [data-kind="in"]')
    await key('8')
    await key('0')
    await tap('.finish')
    assert.equal((await read()).records.length, 2)
    await p.reload()
    const b = await read()
    assert.equal(b.records.length, 2)
    assert.equal(b.records[1].note, '测试午饭')
    assert.equal(b.records[0].kind, 'in')
    await tap('.budget-strip')
    await tap('.setup')
    await el('[data-index="total"]').fill('100')
    await el('input[data-index="0"]').fill('110')
    await tap('.action-footer .mini-action')
    assert.match(await text('#toast'), /超出/)
    await el('input[data-index="0"]').fill('16')
    await tap('.action-footer .mini-action')
    assert.match(await text('.hint'), /89%/)
    assert.match(await text('.hero-value'), /85.70/)
    await tab('ledger')
    await tap('.eye-hit')
    assert.doesNotMatch(await text('.hero-value'), /14.30/)
    await tab('chart')
    assert.doesNotMatch(await text('.donut-number'), /14.30/)
    await tap('.segments [data-kind="in"]')
    assert.match(await text('.graph-card'), /收入分类/)
    await tab('user')
    await menu('phone')
    assert.match(await text('.sync-title'), /本地账本/)
    assert.match(await text('.hint'), /配置服务地址/)
    await back()
    await menu('privacy')
    await menu('grid')
    await el('input.new-name').fill('园艺')
    await tap('.icon-choice:nth-child(4)')
    await tap('.mini-action')
    assert.equal((await read()).categories.at(-1).name, '园艺')
    await back()
    await menu('wallet')
    await el('input.new-name').fill('工卡')
    await tap('.mini-action')
    assert.equal((await read()).wallets.at(-1).name, '工卡')
    await back()
    await menu('dates')
    await el('.filter input').fill('午饭')
    assert.match(await text('.result'), /1 笔/)
    await tap('.record-row')
    await tap('.primary')
    await el('input[type=date]').fill('2025-02-28')
    await el('.pay-picker select').selectOption('4')
    await tap('.finish')
    assert.match(await text('.bill-meta'), /2025年2月28日/)
    await back()
    await back()
    await tab('ledger')
    assert.match(await text('.month'), /2025年2月/)
    assert.equal((await read()).records[1].method, (await read()).wallets.at(-1).id)
    console.log('连续记账、持久化、预算、隐私、分类、支付、日历和跨月改账通过')
    await tab('user')
    await menu('export')
    await tap('.primary')
    let [dl] = await Promise.all([p.waitForEvent('download'), ok()])
    assert.ok(fs.readFileSync(await dl.path(), 'utf8').includes('测试午饭'))
    await back()
    await menu('folder')
    await tap('.primary')
    ;[dl] = await Promise.all([p.waitForEvent('download'), ok()])
    const blob = fs.readFileSync(await dl.path(), 'utf8')
    assert.deepEqual(JSON.parse(blob), await read())
    await el('[data-hit=paste]').tap()
    await el('textarea').fill('{"invalid":true}')
    await tap('[data-hit=restoreText]')
    await ok()
    assert.deepEqual(JSON.parse(blob), await read())
    const restore = JSON.parse(blob)
    restore.name = '小橘的日常'
    await el('textarea').fill(JSON.stringify(restore))
    await tap('[data-hit=restoreText]')
    await ok()
    await ok()
    await p.reload()
    assert.deepEqual(await read(), restore)
    console.log('CSV 下载、备份、损坏文件保护和恢复通过')

    await tab('user')
    await menu('folder')
    assert.match(await text('.restore-point'), /恢复前的本机账本/)
    await capture('point')
    await tap('.point-use')
    await ok()
    await ok()
    assert.deepEqual(await read(), JSON.parse(blob))
    await tab('user')
    await menu('folder')
    await tap('.point-use')
    await ok()
    await ok()
    assert.deepEqual(await read(), restore)
    await tab('user')
    await menu('folder')
    await tap('.point-clear')
    await ok()
    assert.equal(await p.locator('.restore-point').count(), 0)
    await back()
    await tab('ledger')
    const deletedId = await el('.record-row').getAttribute('data-id')
    const deleting = (await read()).records.find(r => r.id === deletedId)
    await tap('.record-row')
    await tap('.remove')
    await ok()
    assert.equal((await read()).records.length, 1)
    await tap('.undo-bar [data-hit=undo]')
    assert.equal((await read()).records.length, 2)
    await tap('.record-row')
    await tap('.remove')
    await ok()
    await p.reload()
    await tab('user')
    await menu('erase')
    assert.equal(await p.locator('.bin-item').count(), 1)
    assert.equal(await text('.bin-value'), (deleting.kind === 'in' ? '+' : '−') + (deleting.value / 100).toFixed(2))
    await tap('.discard')
    await tap('#popup button:first-child')
    await tap('.recover')
    await ok()
    assert.equal(await p.locator('.bin-item').count(), 0)
    assert.equal((await read()).records.length, 2)
    assert.deepEqual((await read()).records.find(r => r.id === deleting.id), deleting)
    await back()
    assert.deepEqual(await read(), restore)
    await tab('ledger')
    console.log('恢复点往返、快捷撤销、重启后恢复、取消永久移除通过')

    // 浏览器预览不连接真实服务。用隔离的测试账户检查同步页面各项操作。
    await p.evaluate(() => {
      let remote = {
        revision: 1,
        mutationId: 'test-0001',
        book: { ...getApp().book, name: '另一台设备' },
      }
      getApp().sync.api = {
        configured: true,
        account: async () => 'preview-fixture',
        read: async () => remote,
        write: async (_, change) => {
          remote = {
            revision: remote.revision + 1,
            book: change.book,
            mutationId: change.mutationId,
          }
          return remote
        },
        logout: async () => {},
      }
    })
    await tab('user')
    await menu('phone')
    assert.match(await text('.primary'), /开启同步/)
    if (process.env.SYNC_PREVIEW) await p.screenshot({ path: process.env.SYNC_PREVIEW })
    await tap('.primary')
    await ok()
    await p.waitForSelector('[data-choice=local]')
    assert.match(await text('.sync-title'), /待处理冲突/)
    assert.match(await text('.diff-note'), /昵称有差异/)
    assert.match(await text('.diff-same'), /账单内容一致/)
    await p.evaluate(async () => {
      const api = getApp().sync.api
      const cloud = await api.read()
      const records = cloud.book.records.map(r => ({ ...r }))
      records[0].note = '另一台设备上的修改'
      records[1].id = 'otherPreview'
      records.push({ ...records[1], id: 'otherSecond', note: '云端多一笔' })
      await api.write(null, { mutationId: 'change-from-other-device', book: { ...cloud.book, records } })
    })
    await tap('[data-hit=compareAgain]')
    await p.waitForSelector('.diff-grid')
    assert.deepEqual(await p.locator('.diff-grid text').allTextContents(), ['1', '2', '1'])
    await capture('conflict')
    await tap('[data-choice=remote]')
    await tap('#popup button:first-child')
    assert.deepEqual(await read(), restore)
    await tap('[data-choice=local]')
    await ok()
    await p.waitForSelector('[data-hit=disconnect]')
    assert.match(await text('.sync-title'), /已同步/)
    assert.equal(await p.evaluate(() => getApp().storage.previous().source), 'cloud')
    // 用同一笔的两种修改检查增量冲突，选择云端时保留本机其他修改。
    await p.evaluate(async () => {
      const app = getApp()
      const entry = { ...app.book.records[0], note: '云端这笔' }
      app.sync.api.changes = async (_, from) => ({
        from, revision: from + 1, mutationId: 'remote-edit-01', firstMutationId: 'remote-edit-01',
        reset: false, upserts: [{ entry, index: 0 }], deletes: [], settings: null,
      })
      app.sync.api.push = async (_, request) => ({
        revision: request.expectedRevision + 1, mutationId: request.mutationId,
      })
      app.update((b) => {
        b.records[0].note = '本机这笔'
        b.records[1].note = '只在本机修改'
      })
      await app.sync.run({ retry: true })
    })
    await p.waitForSelector('[data-choice=remote]')
    assert.match(await text('[data-choice=remote]'), /冲突项保留云端修改/)
    assert.deepEqual(await p.locator('.diff-grid text').allTextContents(), ['1', '1', '0'])
    assert.match(await text('.dispute-row'), /备注不同/)
    await capture('incremental')
    await tap('[data-choice=remote]')
    await ok()
    await p.waitForSelector('[data-hit=disconnect]')
    restore.records[0].note = '云端这笔'
    restore.records[1].note = '只在本机修改'
    assert.deepEqual(await read(), restore)
    assert.equal(await p.evaluate(() => getApp().storage.previous().source), 'local')
    console.log('增量冲突选择、保留其他本机修改和本机恢复点通过')
    await tap('[data-hit=disconnect]')
    await ok()
    assert.match(await text('.sync-title'), /本地账本/)
    assert.deepEqual(await read(), restore)
    await back()
    console.log('云同步开启、冲突二次确认、保留本机和断开连接通过')
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [390, 844],
      [430, 932],
    ]) {
      await p.setViewportSize({ width, height })
      await tab('plus')
      await p.waitForFunction(() => current().data.ui.room > 0)
      const sizes = await p.evaluate(() => {
        const rect = (k) => document.querySelector(k).getBoundingClientRect()
        return {
          top: rect('.amount').bottom,
          scrollEnd: rect('.category-scroll').bottom,
          iconsEnd: rect('.category:nth-child(12)').bottom,
          keyBottom: rect('.finish').bottom,
          meta: rect('.note').top,
          viewport: innerHeight,
          overflow: document.querySelector('#scroll').scrollWidth - innerWidth,
        }
      })
      console.log(width, sizes)
      assert.ok(sizes.overflow <= 1 && sizes.keyBottom < sizes.viewport)
      assert.ok(sizes.meta >= sizes.scrollEnd - 1 && sizes.iconsEnd <= sizes.scrollEnd + 1)
      await tap('.category:last-child')
      assert.equal(await text('.category.selected text'), '园艺')
      await back()
    }
    // 在独立的预览存储构造多笔记录，检查隐藏金额、整组清空及小屏适配。
    await p.setViewportSize({ width: 390, height: 844 })
    await p.evaluate(() => {
      const app = getApp()
      const rows = load('lib/example')().records.slice(0, 5)
      app.update((b) => { b.records = rows })
      for (const row of rows.slice(0, 4)) load('lib/recovery').remove(app, row)
      app.undoId = ''
    })
    await tab('user')
    await menu('erase')
    await capture('recent')
    await p.setViewportSize({ width: 320, height: 568 })
    assert.equal(await p.locator('.bin-item').count(), 4)
    assert.ok(await p.evaluate(() => document.querySelector('#scroll').scrollWidth <= innerWidth + 1))
    await back()
    await menu('privacy')
    await menu('erase')
    assert.equal(await text('.bin-value'), '••••')
    await tap('.bin-tools .danger')
    await ok()
    assert.equal(await p.locator('.bin-item').count(), 0)
    assert.equal((await read()).records.length, 1)
    console.log('最近删除列表、金额隐藏、小屏布局及清空独立于当前账本通过')
    assert.deepEqual(errors, [])
  } finally {
    console.log('脚本异常', errors)
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
