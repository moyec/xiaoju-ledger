const test = require('node:test')
const assert = require('node:assert/strict')
const B = require('../miniprogram/lib/book')
const summary = require('../miniprogram/lib/summary')
const example = require('../miniprogram/lib/example')
const createStorage = require('../miniprogram/lib/storage')
const recovery = require('../miniprogram/lib/recovery')
const HEAD = 'orange.ledger.1'
let definition
global.App = (app) => { definition = app }
require('../miniprogram/app')
delete global.App

function fixture(book = example()) {
  const values = new Map()
  const alerts = []
  const wx = {
    getStorageSync: (k) => structuredClone(values.get(k)),
    setStorageSync: (k, v) => values.set(k, structuredClone(v)),
    removeStorageSync: (k) => values.delete(k),
    showModal: (o) => alerts.push(o),
  }
  global.wx = wx
  const storage = createStorage(wx)
  storage.save(book)
  const app = { ...definition, book, storage, sync: { changed() {} } }
  return { app, storage, values, alerts, wx }
}

test('旧版分块账本无损升级，重启后恢复原金额、备注、日期及预算，避免重复恢复', () => {
  const { app, storage, values } = fixture()
  const original = structuredClone(app.book)
  const row = app.book.records[0]
  const budget = () => summary.budgetView(app.book, '2026-12', B.aggregate(B.inMonth(app.book, '2026-12')))
  assert.equal(recovery.remove(app, row), true)
  assert.equal(budget().amount, '1,752.00')
  app.storage = createStorage(global.wx)
  app.loadLocal()
  assert.equal(app.book.records.length, 47)
  assert.equal(app.storage.recent()[0].record.id, row.id)
  assert.ok(!('recent' in JSON.parse(JSON.stringify(app.book))))
  assert.deepEqual(Object.keys(values.get(HEAD)).sort(), ['n', 'recent', 'size', 'tag'])
  assert.equal(recovery.describe(storage.recent()[0], true).value, '••••')
  assert.equal(recovery.restore(app, row.id), true)
  assert.deepEqual(app.book, original)
  assert.equal(budget().amount, '1,720.00')
  assert.equal(storage.recent().length, 0)
  assert.equal(recovery.restore(app, row.id), false)
  assert.equal(storage.load().records.length, 48)
})

test('模拟写入索引失败，删除和恢复均不产生半完成记录', () => {
  const { app, storage, values, wx } = fixture()
  const row = app.book.records[0]
  const commit = wx.setStorageSync
  function full(k, v) {
    if (k === HEAD) throw Error('disk full')
    commit(k, v)
  }
  const keys = () => [...values.keys()].sort()
  const initial = keys()
  wx.setStorageSync = full
  assert.equal(recovery.remove(app, row), false)
  assert.deepEqual(keys(), initial)
  assert.equal(storage.load().records.length, 48)
  assert.equal(storage.recent().length, 0)
  wx.setStorageSync = commit
  recovery.remove(app, row)
  const deleted = keys()
  wx.setStorageSync = full
  assert.equal(recovery.restore(app, row.id), false)
  assert.deepEqual(keys(), deleted)
  assert.equal(app.book.records.length, 47)
  assert.equal(storage.recent()[0].record.id, row.id)
  assert.throws(() => storage.forget(row.id))
  assert.equal(storage.recent().length, 1)
})

test('同一分钟内的多笔账单，撤销中间一笔后保持原顺序', () => {
  const original = example()
  const at = original.records[0]
  for (const r of original.records.slice(1, 3)) Object.assign(r, { date: at.date, time: at.time })
  const { app } = fixture(original)
  const row = original.records[1]
  recovery.remove(app, row)
  assert.equal(recovery.restore(app, row.id), true)
  assert.deepEqual(app.book, original)
})

test('最近删除仅保留 100 笔，满 30 天后自动失效并在加载时清理', (t) => {
  let now = 1800000000000
  t.mock.method(Date, 'now', () => now)
  const b = example()
  b.records = Array.from({ length: 101 }, (_, n) => ({ ...b.records[0], id: 'id' + n }))
  const { app, storage, values } = fixture(b)
  for (const row of b.records) {
    assert.equal(recovery.remove(app, row), true)
    now++
  }
  assert.equal(storage.recent().length, 100)
  assert.equal(storage.recent().at(-1).record.id, 'id1')
  now = 1800000000000 + 30 * 86400000 + 99
  assert.equal(storage.recent().length, 1)
  assert.equal(storage.recent()[0].record.id, 'id100')
  now++
  assert.equal(storage.recent().length, 0)
  storage.load()
  assert.equal(values.get(HEAD).recent.length, 0)
  assert.equal(recovery.restore(app, 'id100'), false)
})

test('示例账本与个人删除记录隔离，清除删除记录不改动账本或同步状态', () => {
  const { app, storage } = fixture()
  storage.setCloud({ revision: 4, accountId: 'test', dirty: false })
  recovery.remove(app, app.book.records[0])
  recovery.remove(app, app.book.records[0])
  const meta = storage.metadata()
  const before = storage.load()
  assert.equal(meta.cloud.dirty, true)
  app.demo = true
  app.book = example()
  recovery.remove(app, app.book.records[0])
  assert.equal(storage.recent().length, 2)
  assert.equal(recovery.recent(app).length, 1)
  assert.equal(recovery.restore(app, storage.recent()[0].record.id), false)
  assert.equal(recovery.restore(app, recovery.recent(app)[0].record.id), true)
  assert.equal(recovery.recent(app).length, 0)
  assert.equal(app.book.records.length, 48)
  storage.forget(storage.recent()[0].record.id)
  assert.equal(storage.recent().length, 1)
  storage.forget()
  assert.equal(storage.recent().length, 0)
  assert.deepEqual(storage.metadata(), meta)
  assert.deepEqual(storage.load(), before)
})

test('整本替换只保留一份恢复点，日常编辑保留它，过期的确认不能误删下一份', () => {
  const { app, storage, values } = fixture()
  const original = app.book
  storage.setCloud({ accountId: 'test', revision: 7, dirty: false })
  const next = { ...B.empty(), name: '次月账本' }
  assert.ok(app.update(next, { restore: true }))
  const point = storage.previous()
  assert.equal(point.count, 48)
  assert.ok(!point.cloud && !point.previous)
  assert.deepEqual(storage.readPrevious(point.tag), original)
  app.update((b) => { b.hide = true })
  assert.deepEqual(storage.previous(), point)
  const second = app.book
  assert.ok(app.update(storage.readPrevious(point.tag), { restore: true }))
  assert.deepEqual(storage.load(), original)
  assert.equal(storage.metadata().cloud.revision, 7)
  assert.equal(storage.metadata().cloud.dirty, true)
  const last = storage.previous()
  assert.deepEqual(storage.readPrevious(last.tag), second)
  assert.throws(() => storage.clearPrevious(point.tag))
  assert.equal(values.size, 3)
  storage.clearPrevious(last.tag)
  assert.equal(storage.previous(), null)
  assert.equal(values.size, 2)
  assert.deepEqual(storage.load(), original)
})

test('磁盘空间不足时保留原账本和旧恢复点，当前块损坏时可以从恢复点找回', () => {
  const { app, storage, values, wx } = fixture()
  const original = app.book
  const next = B.empty()
  app.update(next, { restore: true })
  const point = storage.previous()
  const commit = wx.setStorageSync
  wx.setStorageSync = () => { throw Error('disk full') }
  assert.equal(app.update(example(), { restore: true }), false)
  assert.throws(() => storage.clearPrevious(point.tag))
  assert.deepEqual(storage.readPrevious(point.tag), original)
  assert.deepEqual(storage.load(), next)
  wx.setStorageSync = commit
  values.delete(HEAD + '.' + storage.metadata().tag + '.0')
  app.loadLocal()
  assert.equal(app.blocked, true)
  assert.ok(app.update(storage.readPrevious(point.tag), { restore: true }))
  assert.equal(app.blocked, false)
  assert.deepEqual(storage.load(), original)
  assert.equal(storage.metadata().cloud, null)
})

test('备份导入拒绝附带的同步元数据，外部恢复相同账单后自动移出最近删除', () => {
  const { app, storage } = fixture()
  const original = app.book
  assert.deepEqual(B.validateBackup(original), original)
  assert.throws(() => B.validateBackup({ ...original, cloud: { token: 'never-import' } }))
  const invalid = structuredClone(original)
  invalid.records[0].ref = 'unexpected'
  assert.throws(() => B.validateBackup(invalid))
  recovery.remove(app, original.records[0])
  assert.equal(storage.recent().length, 1)
  storage.save(original, { accountId: 'test', dirty: false, revision: 2 })
  assert.equal(storage.recent().length, 0)
  assert.equal(storage.previous(), null)
})

test('恢复已移除分类的账单时只补回停用项，不改变新账本默认分类', () => {
  const b = example()
  b.categories.push({ ...b.categories[0], id: 'plant', name: '园艺' })
  b.wallets.push({ id: 'work', name: '工卡', enabled: true })
  const row = { ...b.records[0], cat: 'plant', method: 'work' }
  b.records[0] = row
  const { app, storage } = fixture(b)
  recovery.remove(app, row)
  app.update(B.empty(), { restore: true })
  assert.equal(recovery.restore(app, row.id), true)
  const saved = storage.load()
  assert.equal(saved.categories.at(-1).enabled, false)
  assert.equal(saved.wallets.at(-1).enabled, false)
  assert.equal(saved.categories[0].id, 'food')
  assert.deepEqual(saved.records[0], row)
})

test('先删除账单、再合并分类和支付方式，重启后恢复账单不会带回已删除项或丢失退款', () => {
  const Manage = require('../miniprogram/lib/manage')
  const F = require('../miniprogram/lib/finance')
  for (const demo of [false, true]) {
    const book = B.empty()
    Manage.save(book, { kind: 'out', name: '饮品', icon: 'coffee' })
    Manage.save(book, { payment: true, name: '储值卡', icon: 'voucher' })
    const cat = book.categories.at(-1).id, method = book.wallets.at(-1).id
    const row = { id: 'juice', cat, method, kind: 'out', value: 1500, date: '2026-12-16', time: '11:10', note: '' }
    book.records.push(row)
    F.refund(book, row.id, 300, row.date, '退回')
    const { app, wx } = fixture(book)
    app.demo = demo
    assert.ok(recovery.remove(app, row))
    function remap(payment, id, target) {
      assert.deepEqual(Manage.removal(app.book, payment, id, recovery.recent(app)).uses, ['1 笔最近删除的账单'])
      return app.update((b) => Manage.remove(b, payment, id, target, recovery.recent(app)), {
        remap: { id, payment, target },
      })
    }
    if (!demo) {
      const write = wx.setStorageSync
      wx.setStorageSync = (k, v) => {
        if (k === HEAD) throw Error('写入失败')
        write(k, v)
      }
      assert.equal(remap(false, cat, 'food'), false)
      assert.equal(recovery.recent(app)[0].record.cat, cat)
      assert.ok(app.book.categories.some((c) => c.id === cat))
      wx.setStorageSync = write
    }
    assert.ok(remap(false, cat, 'food'))
    assert.ok(remap(true, method, 'p2'))
    if (!demo) {
      app.storage = createStorage(wx)
      app.loadLocal()
    }
    assert.equal(recovery.recent(app)[0].category.id, 'food')
    assert.equal(recovery.recent(app)[0].wallet.id, 'p2')
    assert.ok(recovery.restore(app, row.id))
    assert.deepEqual(app.book.records[0], { ...row, cat: 'food', method: 'p2' })
    assert.deepEqual(app.book.extras.refunds, book.extras.refunds)
    assert.ok(!app.book.categories.some((c) => c.id === cat))
    assert.ok(!app.book.wallets.some((w) => w.id === method))
    assert.equal(recovery.recent(app).length, 0)
    B.validateBackup(app.book)
  }
})

test('缺少默认支付方式的旧备份导入后原内置项保留为停用，不覆盖备份的首选支付方式', () => {
  const { app, storage } = fixture(B.empty())
  const incoming = B.empty()
  incoming.wallets = [{ id: 'p1', enabled: true, name: '现金' }]
  const original = structuredClone(incoming)
  assert.ok(app.update(B.validateBackup(incoming), { restore: true }))
  assert.deepEqual(incoming, original)
  assert.deepEqual(app.book.wallets.map((v) => [v.id, v.enabled]),
    [['p1', true], ['p0', false], ['p2', false], ['p3', false]])
  assert.deepEqual(storage.load(), app.book)
  assert.equal(app.book.wallets[0].name, '现金')
})
