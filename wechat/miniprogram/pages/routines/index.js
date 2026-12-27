const B = require('../../lib/book')
const WalletIcons = require('../../lib/wallet-icons')
const U = require('../../lib/ui')
const R = require('../../lib/routines')
const Entry = require('../../lib/entry')
const Prefs = require('../../lib/entry-settings')
const X = require('../../lib/extras')
const periods = Object.keys(R.labels)
const labels = periods.map((k) => R.labels[k])

Page({
  ...U.basic(),
  data: { ui: {}, title: '快捷记账', rows: [], key: 'templates', labels, form: null },
  onLoad(options) {
    const key = options.key === 'rules' ? 'rules' : 'templates'
    this.setData({ ui: U.layout(), key, cycle: key === 'rules' })
    this.refresh()
    if (options.from) {
      const row = getApp().book.records.find((r) => r.id === options.from)
      if (row) this.form(row)
    }
  },
  onShow() { if (!this.data.form) this.refresh() },
  back() {
    if (!this.data.form) return U.back()
    this.setData({ form: null })
    this.refresh()
  },
  tab(e) {
    const key = e.currentTarget.dataset.key
    this.setData({ key, cycle: key === 'rules' })
    this.refresh()
  },
  refresh() {
    const app = getApp(), b = app.book, key = this.data.key
    const cats = B.indexById(b.categories), wallets = B.indexById(b.wallets)
    const allowed = R.limit(key, app.premiumBook())
    const rows = X.get(b)[key].map((t, i) => ({
      id: t.id, name: t.title, icon: cats[t.cat].icon, cat: cats[t.cat].name, wallet: wallets[t.method].name,
      value: (t.kind === 'in' ? '+' : '−') + U.cash(b, t.value, true), income: t.kind === 'in',
      locked: i >= allowed, next: t.next || '', period: R.labels[t.period] || '', auto: !!t.auto,
      paused: !!t.paused, due: t.next && !t.auto && !t.paused && t.next <= app.today(),
    }))
    this.setData({
      title: this.data.cycle ? '周期记账' : '快捷记账', rows,
      free: R.limit(key, false), paid: app.premiumBook(),
    })
  },
  add() { this.form() },
  preset(e) {
    const b = getApp().book
    const breakfast = e.currentTarget.dataset.id === 'food'
    this.form({ title: breakfast ? '早餐' : '地铁', cat: breakfast ? 'food' : 'transit', kind: 'out',
      value: breakfast ? 800 : 300, method: b.wallets.find((w) => w.enabled).id })
  },
  edit(e) {
    const app = getApp(), index = Number(e.currentTarget.dataset.index)
    const item = X.get(app.book)[this.data.key][index]
    if (index >= R.limit(this.data.key, app.premiumBook())) return U.memberPrompt('编辑更多项目')
    this.form(item, true)
  },
  form(value, editing = false) {
    const app = getApp(), b = app.book, key = this.data.key, item = value || {}
    if (!editing && X.get(b)[key].length >= R.limit(key, app.premiumBook())) return U.memberPrompt('添加更多项目')
    const kind = item.kind || 'out'
    const wallets = WalletIcons.displayList(b, b.wallets.filter((v) => v.enabled || v.id === item.method))
    const cats = b.categories.filter((v) => v.kind === kind && (v.enabled || v.id === item.cat))
    this.original = editing ? item : null
    this.setData({
      title: (editing ? '编辑' : '新建') + (this.data.cycle ? '周期账单' : '快捷模板'),
      cats, wallets,
      form: {
        title: item.title || (item.note || '').slice(0, 16), amount: item.value ? String(item.value / 100) : '',
        kind, note: item.note || '', start: item.start || app.today(),
        cat: Math.max(0, cats.findIndex((c) => c.id === item.cat)),
        method: Math.max(0, wallets.findIndex((w) => w.id === item.method)),
        period: item.period ? periods.indexOf(item.period) : 2, auto: !!item.auto,
      },
    })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  input(e) {
    const key = e.currentTarget.dataset.field
    const text = e.detail.value
    this.setData({ form: { ...this.data.form, [key]: ['period', 'method', 'cat'].includes(key) ? Number(text) : text } })
  },
  setKind(e) {
    const kind = e.currentTarget.dataset.kind
    if (this.data.form.kind === kind) return
    const cats = getApp().book.categories.filter((c) => c.enabled && c.kind === kind)
    this.setData({ cats, form: { ...this.data.form, kind, cat: 0 } })
  },
  mode() { this.setData({ form: { ...this.data.form, auto: !this.data.form.auto } }) },
  save() {
    const app = getApp(), d = this.data, f = d.form
    if (!f.title.trim()) return U.toast('请填写名称')
    let value
    try { value = B.parse(f.amount) } catch (error) { return U.toast(error.message) }
    if (value <= 0) return U.toast('请输入大于零的金额')
    const old = this.original
    const item = {
      id: old ? old.id : B.id(), title: f.title.trim(), kind: f.kind, cat: d.cats[f.cat].id,
      method: d.wallets[f.method].id, value, note: f.note.trim(),
    }
    const sameDates = old && old.start === f.start && old.period === periods[f.period]
    if (d.cycle) Object.assign(item, {
      start: f.start, next: sameDates ? old.next : f.start, period: periods[f.period],
      auto: f.auto, paused: !!(old && old.paused),
    })
    const commit = () => {
      const ok = app.update((book) => {
        const list = X.edit(book)[d.key]
        const index = old ? list.findIndex((v) => v.id === old.id) : list.length
        B.check(index >= 0 && index < R.limit(d.key, app.premiumBook()), '请核对会员权益或重新选择项目')
        list[index] = item
        if (d.cycle && item.auto && !item.paused) R.auto(book, app.today(), app.premiumBook())
      })
      if (ok) { this.back(); U.toast('已保存') }
    }
    if (d.cycle && f.auto && item.next <= app.today() && !item.paused) {
      U.confirm('确认自动入账', '将从 ' + item.next + ' 起按周期补记至今天，以后每期自动记账。不会从支付账户扣款。', commit, '确认')
    } else commit()
  },
  record(e) {
    const app = getApp(), id = e.currentTarget.dataset.id
    if (this.posting) return
    const item = X.get(app.book).templates.find((v) => v.id === id)
    if (!item) return U.toast('模板不存在')
    const row = { ...R.plain(item), date: app.today(), time: app.time() }
    this.posting = true
    Entry.checkDuplicate(app, row, () => {
      this.posting = false
      if (app.currentPage() !== this) return
      if (app.update((b) => R.use(b, id, row.date, row.time, app.premiumBook()))) {
        app.month = row.date.slice(0, 7)
        Prefs.remember(app, row.method)
        U.toast('已记入今天的账单')
      }
    }, () => { this.posting = false })
  },
  decide(e) {
    const app = getApp(), { id, date, action } = e.currentTarget.dataset
    if (this.posting) return
    const skip = action === 'skip'
    const save = () => {
      this.posting = false
      if (app.currentPage() !== this) return
      if (app.update((b) => R.decide(b, id, date, app.today(), app.premiumBook(), skip))) {
        this.refresh()
        U.toast(skip ? '已跳过本期' : '本期已入账')
      }
    }
    if (skip) return U.confirm('跳过本期？', date + ' 这一期不会生成账单。', save, '跳过')
    const item = X.get(app.book).rules.find((v) => v.id === id)
    if (!item) return U.toast('周期账单不存在')
    this.posting = true
    Entry.checkDuplicate(app, { ...R.plain(item), date, time: '00:00' }, save, () => { this.posting = false })
  },
  pause(e) {
    const app = getApp(), id = e.currentTarget.dataset.id
    if (app.update((book) => {
      const r = X.edit(book).rules.find((item) => item.id === id)
      if (r.paused) R.resume(r, app.today())
      else r.paused = true
    })) this.refresh()
  },
  remove(e) {
    const { id } = e.currentTarget.dataset, key = this.data.key
    U.confirm('删除' + (this.data.cycle ? '周期规则' : '快捷模板') + '？', '已入账的流水会保留。', () => {
      if (getApp().update((b) => { b.extras[key] = b.extras[key].filter((r) => r.id !== id) })) this.refresh()
    }, '删除', true)
  },
})
