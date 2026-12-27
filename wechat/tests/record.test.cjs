const test = require('node:test')
const assert = require('node:assert/strict')
const B = require('../miniprogram/lib/book')
const Entry = require('../miniprogram/lib/entry')
const Prefs = require('../miniprogram/lib/entry-settings')
const src = require.resolve('../miniprogram/pages/record/index')

function setup(t) {
  const disk = new Map(), dialogs = [], notices = []
  let page, spec
  const app = {
    book: B.empty(), demo: false, base: 'test', owner: 'one',
    today: () => '2026-03-31', time: () => '19:20', accountOwner() { return this.owner },
    update(change) {
      if (this.failed) return false
      const b = structuredClone(this.book)
      change(b)
      this.book = B.validateBackup(b)
      return true
    },
  }
  global.wx = {
    getStorageSync(k) { return structuredClone(disk.get(k)) },
    setStorageSync(k, v) { disk.set(k, structuredClone(v)) },
    removeStorageSync(k) { disk.delete(k) },
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }),
    showToast(o) { notices.push(o.title) },
    showModal(o) { dialogs.push(o) },
    navigateBack() { page.onUnload() },
  }
  global.getApp = () => app
  global.getCurrentPages = () => [{}, page]
  global.Page = (s) => { spec = s }
  require(src)
  t.after(() => {
    delete require.cache[src]
    delete global.wx
    delete global.Page
    delete global.getApp
    delete global.getCurrentPages
  })
  function open(opts = {}) {
    page = { ...spec, data: structuredClone(spec.data), setData(patch) { Object.assign(this.data, patch) } }
    page.onLoad(opts)
    return page
  }
  const key = (k) => page.key({ currentTarget: { dataset: { key: k } } })
  const type = (s) => [...s].forEach(key)
  const confirm = (ok = true) => dialogs.shift().success({ confirm: ok, cancel: !ok })
  return { app, open, dialogs, notices, key, type, confirm }
}

test('意外退出时即存，续填保留算式、账期、支付、收支、分类与备注，保存后清理', (t) => {
  const { app, open, dialogs, key, type, confirm } = setup(t)
  const first = open({ month: '2024-02' })
  first.kindChanged({currentTarget:{dataset:{kind:'in'}}})
  first.category({currentTarget:{dataset:{id:'gift'}}})
  first.walletChanged({detail:{value:'2'}})
  first.noteChanged({detail:{value:'压岁钱'}})
  first.timeChanged({detail:{value:'11:36'}})
  type('22÷3×')
  assert.equal(Entry.draft(app,'new').form.amount, '22÷3×')
  first.onHide()
  first.onUnload()
  assert.equal(app.book.records.length, 0)
  const resumed = open()
  assert.equal(dialogs.length, 1)
  assert.doesNotMatch(dialogs[0].content, /压岁钱|22/)
  confirm()
  assert.equal(resumed.data.amount, '22÷3×')
  key('3')
  key('=')
  assert.equal(resumed.data.amount, '22.00')
  type('+5')
  key('again')
  assert.equal(resumed.data.note, '')
  assert.equal(resumed.data.date, '2024-02-29')
  assert.equal(Entry.draft(app, 'new'), undefined)
  assert.deepEqual({ ...app.book.records[0], id:'x' }, {
    id:'x', date:'2024-02-29', time:'11:36', cat:'gift', method:'p2', note:'压岁钱', value:2700, kind:'in',
  })
  type('3.12')
  resumed.done()
  assert.equal(app.book.records.length, 2)
  assert.equal(Entry.draft(app, 'new'), undefined)
  assert.equal(open().data.wallet, 2)
  assert.equal(dialogs.length, 0)
})

test('取消重复提醒与保存失败均保留输入及草稿，重复点击和旧的确认回调只能提交一次', (t) => {
  const { app, open, dialogs, type, key, confirm } = setup(t)
  const p = open()
  type('4+6')
  key('again')
  type('10')
  p.noteChanged({detail:{value:'两份早餐'}})
  p.done()
  p.done()
  assert.equal(dialogs.length, 1)
  assert.match(dialogs[0].title, /重复/)
  confirm(false)
  assert.equal(p.data.amount, '10')
  assert.equal(app.book.records.length, 1)
  app.failed = true
  p.done()
  confirm()
  assert.equal(Entry.draft(app, 'new').form.note, '两份早餐')
  assert.equal(app.book.records.length, 1)
  app.failed = false
  p.done()
  const stale = dialogs[0].success
  confirm()
  stale({ confirm:true })
  assert.equal(Entry.draft(app, 'new'), undefined)
  assert.equal(app.book.records.length, 2)
})

test('恢复前删除分类、停用支付方式会提示替代项，用户主动放弃后不再出现', (t) => {
  const { app, open, dialogs, type, confirm } = setup(t)
  const p = open()
  type('15')
  p.category({currentTarget:{dataset:{id:'coffee'}}})
  p.walletChanged({detail:{value:'1'}})
  p.onUnload()
  app.book.categories = app.book.categories.filter((v) => v.id !== 'coffee')
  app.book.wallets[1].enabled = false
  const next = open()
  assert.match(dialogs[0].content, /分类不可用.*支付方式不可用/)
  confirm()
  assert.equal(next.data.cat, 'food')
  assert.equal(next.data.wallet, 0)
  assert.equal(next.data.amount, '15')
  next.onUnload()
  const another = open()
  confirm(false)
  assert.equal(another.data.amount, '')
  another.onUnload()
  open()
  assert.equal(dialogs.length, 0)
})

test('编辑、普通新账与复制草稿分离，原账单另端更新后不覆盖', (t) => {
  const { app, open, dialogs, type, confirm } = setup(t)
  const p = open()
  type('35')
  p.done()
  const id = app.book.records[0].id
  const edit = open({id})
  type('38')
  edit.onUnload()
  const copy = open({copy:id})
  type('36')
  copy.onUnload()
  const normal = open()
  assert.equal(dialogs.length, 0)
  type('3')
  normal.onUnload()
  app.book.records[0].value = 3700
  const edited = open({id})
  assert.match(dialogs[0].content, /原账单已有变更/)
  confirm()
  assert.equal(edited.data.editing, false)
  edited.done()
  assert.deepEqual(app.book.records.map((v) => v.value), [3800,3700])
  assert.equal(Entry.draft(app, 'edit:'+id), undefined)
  assert.equal(Entry.draft(app, 'copy:'+id).form.amount, '36')
  assert.equal(Entry.draft(app, 'new').form.amount, '3')
})

test('取消后离开、切账号及重复确认的迟到回调不能写入其他身份的账本', (t) => {
  const { app, open, type, key, confirm } = setup(t)
  const p = open()
  type('15')
  key('again')
  type('15')
  p.done()
  app.owner = 'another'
  confirm()
  p.onUnload()
  assert.equal(app.book.records.length, 1)
  assert.equal(Entry.draft(app, 'new'), undefined)
  app.owner = 'one'
  assert.equal(Entry.draft(app, 'new').form.amount, '15')
})

test('固定支付偏好在再记后仍生效，编辑旧记录不改变上次使用，除零和未完成计算都无法提交', (t) => {
  const { app, open, type, key, notices, dialogs } = setup(t)
  Prefs.setWallet(app, 4)
  const p = open()
  assert.equal(p.data.wallet, 2)
  p.walletChanged({detail:{value:'1'}})
  type('15÷')
  p.done()
  assert.match(notices.at(-1), /补全/)
  type('0')
  p.done()
  assert.match(notices.at(-1), /除数/)
  assert.equal(app.book.records.length, 0)
  key('del')
  key('3')
  key('again')
  assert.equal(p.data.wallet, 2)
  assert.equal(app.book.records[0].method, 'p1')
  p.onUnload()
  const edit = open({ id:app.book.records[0].id })
  edit.walletChanged({detail:{value:'3'}})
  edit.done()
  assert.equal(dialogs.length, 0)
  assert.equal(app.book.records[0].method, 'p3')
  Prefs.setWallet(app, 0)
  assert.equal(open().data.wallet, 1)
})
