const B = require('../../lib/book')
const U = require('../../lib/ui')
const X = require('../../lib/extras')
const F = require('../../lib/finance')
Page({
  ...U.basic(),
  data: { title: '记录退款', ui: {}, amount: '', note: '', list: [] },
  onLoad(options) {
    this.id = options.id
    this.setData({ ui: U.layout() })
    this.refresh()
  },
  refresh() {
    const app = getApp(), b = app.book, r = b.records.find((v) => v.id === this.id && v.kind === 'out')
    if (!r) return U.back()
    const list = X.get(b).refunds.filter((v) => v.record === this.id)
    this.left = r.value - list.reduce((n, row) => n + row.value, 0)
    this.setData({
      original: U.cash(b, r.value), left: U.cash(b, this.left), can: this.left > 0,
      name: r.note || B.indexById(b.categories)[r.cat].name, start: r.date,
      date: r.date > app.today() ? r.date : app.today(), hidden: b.hide,
      list: list.slice().reverse().map((v) => ({ ...v, value: U.cash(b, v.value) })),
    })
  },
  input(e) { this.setData({ [e.currentTarget.dataset.field]: e.detail.value }) },
  all() { this.setData({ amount: String(this.left / 100) }) },
  save() {
    let value
    try { value = B.parse(this.data.amount) } catch (e) { return U.toast(e.message) }
    if (!value || value > this.left) return U.toast('请核对可退金额')
    if (getApp().update((book) => F.refund(book, this.id, value, this.data.date, this.data.note.trim()))) {
      U.toast('退款已记录')
      U.back()
    }
  },
  remove(e) {
    const id = e.currentTarget.dataset.id
    U.confirm('撤销这次退款？', '将重新计算原支出月份的消费和预算。', () => {
      if (getApp().update((b) => { b.extras.refunds = b.extras.refunds.filter((r) => r.id !== id) })) this.refresh()
    }, '撤销', true)
  },
})
