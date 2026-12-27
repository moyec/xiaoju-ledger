const U = require('../../lib/ui')
const B = require('../../lib/book')
const WalletIcons = require('../../lib/wallet-icons')
const R = require('../../lib/routines')
const X = require('../../lib/extras')
const Entry = require('../../lib/entry')
const Prefs = require('../../lib/entry-settings')

Page({
  ...U.basic(),
  data: {
    ui: {}, kind: 'out', cat: '', note: '', amount: '', result: '',
    keys: ['1', '2', '3', '+', 'del', '4', '5', '6', '-', 'again', '7', '8', '9', '×', '.', '0', '=', '÷'],
    categories: [], wallets: [], wallet: 0,
  },
  onLoad(options) {
    const app = getApp(), b = app.book
    const source = options.template
      ? X.get(b).templates.slice(0, R.limit('templates', app.premiumBook())).find((t) => t.id === options.template)
      : b.records.find((row) => row.id === (options.id || options.copy))
    const initial = Entry.entryDate(options.month, app.today(), options.date)
    const r = !source || options.id ? source : { ...R.plain(source), date: initial, time: app.time() }
    if ((options.id || options.copy || options.template) && !r) {
      U.toast('账单不存在')
      return U.back()
    }
    this.scope = Prefs.scope(app)
    this.slot = Entry.slot(options)
    this.original = options.id ? r : null
    this.seed = r
    this.prefs = Prefs.settings(app)
    const wallets = WalletIcons.displayList(b, b.wallets.filter((w) => w.enabled || (r && r.method === w.id)))
    const method = r ? r.method : Prefs.walletChoice(wallets, this.prefs).id
    this.setData({
      ui: U.layout(), editing: !!this.original, wallets,
      wallet: wallets.findIndex((w) => w.id === method),
      time: r ? r.time : app.time(), note: r ? r.note : '', amount: r ? (r.value / 100).toFixed(2) : '',
      ...this.dateInfo(r ? r.date : initial),
    })
    this.selectKind(r ? r.kind : options.kind === 'in' ? 'in' : 'out')
    this.replace = !!r
    this.initial = JSON.stringify(Entry.form(this.data))
    const draft = Entry.draft(app, this.slot)
    if (draft) this.offerDraft(draft)
  },
  active() {
    return !this.closed && this.scope === Prefs.scope(getApp())
  },
  onHide() { this.flush() },
  onUnload() {
    this.flush()
    this.closed = true
  },
  // 表单变动立即写入本机。保存失败时保留 dirty 标记，切后台和返回时再次尝试。
  change(patch) {
    this.setData(patch)
    this.dirty = true
    this.flush()
  },
  flush() {
    if (!this.dirty || !this.active() || this.saved) return
    const form = Entry.form(this.data)
    const changed = (form.amount || form.note.trim()) && this.initial !== JSON.stringify(form)
    if (Entry.saveDraft(getApp(), this.slot, changed ? form : null, this.original)) this.dirty = false
    else if (!this.warned) {
      this.warned = true
      U.toast('草稿未保存，请检查本机存储空间')
    }
  },
  offerDraft(draft) {
    const form = draft.form
    const stale = this.original && !Entry.sameRecord(this.original, draft.original)
    const categories = this.categoryList(form.kind)
    const category = categories.find((c) => c.id === form.cat) || categories[0]
    const wallets = this.data.wallets
    const wallet = wallets.find((w) => w.id === form.method) || Prefs.walletChoice(wallets, this.prefs)
    const tips = [stale ? '原账单已有变更，继续后将另记一笔，保留原账单。' : '上次的输入还没有保存到账本。']
    if (category.id !== form.cat) tips.push('原分类不可用，将改用「' + category.name + '」。')
    if (wallet.id !== form.method) tips.push('原支付方式不可用，将改用「' + wallet.name + '」。')
    this.restoring = true
    wx.showModal({
      title: '继续填写草稿？', content: tips.join(''), confirmText: stale ? '另记一笔' : '继续填写',
      cancelText: '放弃草稿', confirmColor: '#a05a0d',
      success: (res) => {
        this.restoring = false
        if (!this.active()) return
        if (!res.confirm) {
          if (!Entry.saveDraft(getApp(), this.slot, null)) U.toast('草稿清理失败')
          return
        }
        if (stale) this.original = null
        this.replace = false
        this.change({
          editing: !!this.original, kind: form.kind, cat: category.id, categories,
          wallet: wallets.indexOf(wallet), time: form.time, note: form.note,
          amount: form.amount, result: Entry.preview(form.amount), ...this.dateInfo(form.date),
        })
      },
      fail: () => { this.restoring = false },
    })
  },
  categoryList(kind) {
    const b = getApp().book
    const recent = R.frequent(b, kind)
    const pins = this.prefs.pins
    const list = b.categories.filter((c) => c.kind === kind && (c.enabled || (this.seed && c.id === this.seed.cat)))
    return Prefs.order(list, pins).map((c) => ({ ...c, recent: recent.includes(c.id), pinned: pins.includes(c.id) }))
  },
  selectKind(kind) {
    const r = this.seed, categories = this.categoryList(kind)
    const cat = r && r.kind === kind ? r.cat : categories[0].id
    this.setData({ kind, categories, cat })
  },
  kindChanged(e) {
    const kind = e.currentTarget.dataset.kind
    if (kind === this.data.kind) return
    this.selectKind(kind)
    this.dirty = true
    this.flush()
  },
  category(e) { this.change({ cat: e.currentTarget.dataset.id }) },
  pin(e) {
    if (!this.active()) return
    try {
      const pinned = Prefs.togglePin(getApp(), e.currentTarget.dataset.id)
      this.prefs = Prefs.settings(getApp())
      this.setData({ categories: this.categoryList(this.data.kind) })
      U.toast(pinned ? '已在本机置顶' : '已取消置顶')
    } catch (err) { U.toast(err.message) }
  },
  dateInfo(date) {
    const today = getApp().today()
    const display = date === today ? '今天 ' + B.shortDate(date) :
      (date.slice(0, 4) === today.slice(0, 4) ? '' : date.slice(0, 4) + '年') + B.shortDate(date)
    return { date, display, historical: date < today }
  },
  dateChanged(e) { this.change(this.dateInfo(e.detail.value)) },
  today() { this.change({ ...this.dateInfo(getApp().today()), time: getApp().time() }) },
  timeChanged(e) { this.change({ time: e.detail.value }) },
  walletChanged(e) { this.change({ wallet: Number(e.detail.value) }) },
  noteChanged(e) { this.change({ note: e.detail.value }) },
  key(e) {
    if (this.submitting || this.restoring) return
    const k = e.currentTarget.dataset.key
    if (k === 'again') return this.data.editing ? this.clear() : this.commit(true)
    if (k === '=') {
      try {
        const value = B.sum(this.data.amount)
        this.replace = true
        this.change({ amount: (value / 100).toFixed(2), result: '' })
      } catch (err) { U.toast(err.message) }
      return
    }
    const old = this.replace && /^[\d.]$/.test(k) ? '' : this.data.amount
    this.replace = false
    const amount = B.press(old, k)
    if (amount !== this.data.amount) this.change({ amount, result: Entry.preview(amount) })
  },
  clear() {
    this.replace = false
    this.change({ amount: '', result: '' })
  },
  done() { this.commit(false) },
  commit(again) {
    if (this.submitting || this.restoring || !this.active()) return
    const app = getApp(), d = this.data
    let value
    try { value = B.sum(d.amount) } catch (err) { return U.toast(err.message) }
    const record = {
      id: this.original ? this.original.id : B.id(), kind: d.kind, date: d.date, time: d.time,
      value, cat: d.cat, method: d.wallets[d.wallet].id, note: d.note.trim(),
    }
    this.submitting = true
    const save = () => this.save(record, again)
    const changed = !this.original || ['kind', 'cat', 'value', 'date', 'time'].some((k) => this.original[k] !== record[k])
    if (changed) Entry.checkDuplicate(app, record, save, () => { this.submitting = false })
    else save()
  },
  save(record, again) {
    if (!this.active() || !this.submitting) return
    const app = getApp()
    const ok = app.update((b) => {
      if (this.original) {
        const current = b.records.find((r) => r.id === record.id)
        B.check(Entry.sameRecord(current, this.original), '原账单已变更，请返回重新核对')
      }
      B.upsert(b, record)
    })
    if (!ok) {
      this.submitting = false
      return
    }
    this.saved = true
    this.dirty = false
    const cleared = Entry.saveDraft(app, this.slot, null)
    const remembered = this.original || Prefs.remember(app, record.method)
    app.month = record.date.slice(0, 7)
    if (!cleared || !remembered) U.toast('账单已保存，请检查本机存储空间')
    if (again) {
      this.submitting = this.saved = this.replace = false
      this.prefs = Prefs.settings(app)
      const next = Prefs.walletChoice(this.data.wallets, this.prefs)
      this.setData({ amount: '', result: '', note: '', time: app.time(), wallet: this.data.wallets.indexOf(next) })
      this.initial = JSON.stringify(Entry.form(this.data))
      if (cleared && remembered) U.toast('已保存，继续记下一笔')
      return
    }
    if (!this.original) app.tab = 'ledger'
    U.back()
  },
})
