const U = require('../../lib/ui')
const B = require('../../lib/book')
const X = require('../../lib/extras')
const Recovery = require('../../lib/recovery')
Page({
  ...U.basic(),
  data: { title: '账单详情', ui: {} },
  onLoad(options) {
    this.id = options.id
    this.setData({ ui: U.layout() })
  },
  onShow() {
    const b = getApp().book,
      r = b.records.find((r) => r.id === this.id)
    if (!r) return U.back()
    const display = B.describe(b, [r])[0].rows[0]
    this.setData({
      r: display,
      returned: X.refunded(b)[r.id] ? U.cash(b, X.refunded(b)[r.id]) : '',
      gross: U.cash(b, r.value),
      note: r.note,
      when: B.monthText(r.date) + Number(r.date.slice(8)) + '日  ' + r.time,
    })
  },
  refund() {
    U.open('refund', { id: this.id })
  },
  repeat() { U.open('record', { copy: this.id }) },
  edit() {
    U.open('record', { id: this.id })
  },
  remove() {
    const app = getApp(),
      b = app.book
    const record = b.records.find((r) => r.id === this.id)
    if (!record) return U.back()
    const m = record.date.slice(0, 7),
      budget = b.budgets[m]
    const a = B.aggregate(B.inMonth(b, m))
    const remaining = budget ? budget.total - a.out + (record.kind === 'out' ? record.value - (X.refunded(b)[record.id] || 0) : 0) : 0
    const message =
      this.data.r.title +
      '　' +
      this.data.r.value +
      ' 元' +
      (budget
        ? '\n删除后' +
          (remaining < 0 ? '超出预算' : '预算剩余') +
          ' ' +
          U.cash(b, Math.abs(remaining)) +
          ' 元'
        : '') +
      (this.data.returned ? '\n关联的退款也会一起移入最近删除。' : '') +
      (app.demo ? '\n仅影响示例账本，退出示例前可恢复。' : '\n可在「我的 → 最近删除」恢复，最多保留 30 天、100 笔。')
    U.confirm(
      '删除这笔账单？',
      message,
      () => {
        if (Recovery.remove(app, record)) U.back()
      },
      '删除',
      true,
    )
  },
})
