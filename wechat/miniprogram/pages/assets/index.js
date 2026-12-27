const U = require('../../lib/ui')
const B = require('../../lib/book')
const WalletIcons = require('../../lib/wallet-icons')
const X = require('../../lib/extras')
const Spaces = require('../../lib/spaces')
const Removal = require('../../lib/removal')
const F = require('../../lib/finance')
const types = Object.keys(F.types)
const actions = Object.keys(F.actions)
const typeIcons = ['cash', 'debit', 'credit', 'purse']

Page({
  ...U.basic(),
  ...Removal.actions,
  data: {
    payment: true, label: '账户', ...Removal.initial(),
    ui: {}, mode: 'summary', title: '资产账户', walletIcons: WalletIcons.choices, rows: [], list: [], form: {},
    types: types.map((id) => F.types[id]), actions: actions.map((id) => ({ id, title: F.actions[id] })),
  },
  onLoad() { this.setData({ ui: U.layout() }) },
  onShow() {
    if (this.data.mode === 'summary') this.refresh()
    if (this.data.mode === 'entries' && !this.data.deleting) this.showEntries()
  },
  back() {
    if (this.data.deleting) {
      this.setData({ deleting: false, target: '', title: this.data.mode === 'entries' ? this.data.original : '编辑账户' })
      wx.pageScrollTo({ scrollTop: 0, duration: 0 })
      return
    }
    if (this.data.mode === 'summary') return U.back()
    if (this.fromDetail && this.data.mode === 'account') return this.entries({ currentTarget: { dataset: { id: this.walletId } } })
    this.refresh()
  },
  refresh() {
    const app = getApp(), b = app.book
    this.info = F.balance(b, app.today())
    const value = (n) => U.cash(b, n)
    const rows = this.info.rows.map((w) => ({
      id: w.id, name: w.name, icon: WalletIcons.icon(w), label: w.label, enabled: w.enabled,
      amount: value(w.balance), negative: w.balance < 0,
    }))
    this.setData({
      ...Removal.initial(), walletId: '', list: [],
      mode: 'summary', title: '资产账户', rows, assets: value(this.info.assets), debt: value(this.info.debt),
      net: value(this.info.net), premium: app.premiumBook(), form: {},
    })
    this.fromDetail = false
  },
  afterRemoval() {
    this.walletId = ''
    this.refresh()
  },
  // 支付方式和资产账户一一对应。即使用户已在表单改名，删除确认仍显示已保存的名称。
  walletState(w) {
    const app = getApp()
    return {
      ...Removal.initial(), editing: w ? w.id : '', original: w ? w.name : '',
      fixed: !!w && WalletIcons.builtin(w.id), readonly: !Spaces.writable(app) || (!app.demo && app.blocked),
    }
  },
  account(e) {
    const id = e.currentTarget.dataset.id
    const app = getApp()
    if (!Spaces.writable(app) || (!app.demo && app.blocked)) return U.toast('当前账本只读')
    const w = F.balance(app.book, app.today()).rows.find((v) => v.id === id)
    if (id && !w) return this.refresh()
    this.fromDetail = this.data.mode === 'entries'
    this.iconChosen = !!w
    this.setData({
      ...this.walletState(w), mode: 'account', title: w ? '编辑账户' : '新建账户', icon: w ? WalletIcons.icon(w) : 'purse', form: {
        id: w ? id : '', enabled: !w || w.enabled, name: w ? w.name : '', type: w ? types.indexOf(w.type) : 3,
        amount: w ? String(Math.abs(w.initial) / 100) : '', negative: w ? w.initial < 0 : false,
      },
    })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  choose(e) {
    this.iconChosen = true
    this.setData({ icon: e.currentTarget.dataset.icon })
  },
  input(e) {
    const key = e.currentTarget.dataset.field, value = e.detail.value
    const f = { ...this.data.form, [key]: ['src','dest','type'].includes(key) ? Number(value) : value }
    if (key === 'type') {
      f.negative = types[f.type] === 'credit'
      if (!this.iconChosen) this.setData({ icon: typeIcons[f.type] })
    }
    this.setData({ form: f })
  },
  sign() { this.setData({ form: { ...this.data.form, negative: !this.data.form.negative } }) },
  toggleEnabled() {
    const f = this.data.form
    if (!f.id) return
    if (f.enabled && !getApp().book.wallets.some((w) => w.id !== f.id && w.enabled)) {
      return U.toast('至少保留一个启用的账户')
    }
    this.setData({ form: { ...f, enabled: !f.enabled } })
  },
  saveAccount() {
    const f = this.data.form
    let initial
    try { initial = B.parse(f.amount || '0') * (f.negative ? -1 : 1) } catch (e) { return U.toast(e.message) }
    if (getApp().update((b) => {
      F.setAccount(b, f.id, f.name.trim(), types[f.type], initial, this.data.icon)
      if (f.id) b.wallets.find((w) => w.id === f.id).enabled = f.enabled
    })) {
      this.refresh()
      U.toast('账户已保存')
    }
  },
  move(e) {
    const app = getApp(), action = e.currentTarget.dataset.action
    if (!app.premiumBook()) return U.memberPrompt(F.actions[action])
    const all = this.info.rows.filter((v) => v.enabled)
    const to = action === 'repay' ? all.filter((v) => v.type === 'credit') : all
    if (!to.length) return U.toast('请先设置一个信用账户')
    if (action !== 'adjust' && all.length < 2) return U.toast('请先添加另一个账户')
    const src = action === 'repay' ? all.findIndex((v) => v.id !== to[0].id) : 0
    const form = { src, dest: action === 'transfer' ? 1 : 0, amount: '', date: app.today(), note: '', negative: false }
    const options = (items) => items.map((w) => ({ id: w.id, name: w.name, amount: U.cash(app.book, w.balance) }))
    this.setData({ mode: 'move', title: F.actions[action], action, form, wallets: options(all), targets: options(to) })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  saveMove() {
    const d = this.data, f = d.form, app = getApp()
    if (!app.premiumBook()) return U.memberPrompt('账户变动')
    let amount
    try { amount = B.parse(f.amount) } catch (error) { return U.toast(error.message) }
    if (!amount) return U.toast('请输入大于零的金额')
    const item = {
      type: d.action, date: f.date, note: f.note.trim(), src: d.action === 'adjust' ? '' : d.wallets[f.src].id,
      dest: d.targets[f.dest].id, value: f.negative ? -amount : amount,
    }
    if (item.dest === item.src) return U.toast('请选择不同账户')
    if (app.update((b) => F.move(b, item))) {
      this.refresh()
      U.toast('已记录账户变动')
    }
  },
  entries(e) {
    this.walletId = e.currentTarget.dataset.id || ''
    this.setData({ mode: 'entries' })
    this.showEntries()
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  showEntries(limit = 40) {
    const app = getApp(), b = app.book, id = this.walletId
    const wallet = F.balance(b, app.today()).rows.find((w) => w.id === id)
    if (id && !wallet) return this.refresh()
    this.limit = limit
    const entries = F.entries(b, id)
    this.setData({
      ...this.walletState(wallet), title: wallet ? wallet.name : '内部流水', walletId: id, mode: 'entries', more: entries.length > limit,
      current: wallet && U.cash(b, wallet.balance) || '', initial: wallet && U.cash(b, wallet.initial) || '',
      list: entries.slice(0, limit).map((v) => ({
        key: v.source + '_' + v.id, id: v.id, source: v.source, record: v.record || '',
        date: v.date, future: v.date > app.today(), text: v.text, note: v.note || '', positive: v.delta > 0,
        value: (id && v.delta > 0 ? '+' : '') + U.cash(b, v.delta),
      })),
    })
  },
  onReachBottom() {
    if (this.data.mode === 'entries' && this.data.more) this.showEntries(this.limit + 40)
  },
  openRow(e) {
    const { source, id, record } = e.currentTarget.dataset
    if (source !== 'move') return U.open('detail', { id: record || id })
    U.confirm('撤销账户变动？', '会重新计算账户余额，不影响收入和支出统计。', () => {
      if (getApp().update((b) => { X.edit(b).movements = X.get(b).movements.filter((m) => m.id !== id) })) {
        this.showEntries()
      }
    }, '撤销', true)
  },
})
