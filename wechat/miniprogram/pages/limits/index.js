const U = require('../../lib/ui')
const B = require('../../lib/book')
const raw = (v) => (v ? String(v / 100) : '')
Page({
  ...U.basic(),
  data: { ui: {}, title: '设置预算', items: [], total: '' },
  onLoad() {
    const app = getApp(),
      b = app.book,
      m = app.month
    const last = new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1, 0)
    this.previous = b.budgets[B.date(last).slice(0, 7)]
    const limit = b.budgets[m] || { parts: {} }
    this.setData({
      ui: U.layout(),
      ...U.monthData(m),
      active: !!limit.total,
      canCopy: !!this.previous,
      total: raw(limit.total),
      items: b.categories
        .filter((c) => c.kind === 'out' && (c.enabled || limit.parts[c.id]))
        .map((c) => ({ ...c, value: raw(limit.parts[c.id]) })),
    })
    this.recalculate()
  },
  copyLast() {
    if (!this.previous) return
    const previous = this.previous
    const items = getApp().book.categories.filter((c) => c.kind === 'out' && (c.enabled || previous.parts[c.id]))
      .map((c) => ({ ...c, value: raw(previous.parts[c.id]) }))
    this.setData({ total: raw(previous.total), items })
    this.recalculate()
    U.toast('已填入上月预算，保存后生效')
  },
  change(e) {
    const i = e.currentTarget.dataset.index
    if (i === 'total') this.setData({ total: e.detail.value })
    else {
      const items = this.data.items.slice()
      items[i] = { ...items[i], value: e.detail.value }
      this.setData({ items })
    }
    this.recalculate()
  },
  recalculate() {
    let note = ''
    this.next = null
    try {
      const total = B.parse(this.data.total || '0'),
        parts = {}
      let used = 0
      for (const c of this.data.items) {
        const n = B.parse(c.value || '0')
        if (n) {
          parts[c.id] = n
          used += n
        }
      }
      if (!total) note = '请填写月总预算'
      else if (total < used) note = '分类预算超出 ' + B.money(used - total) + ' 元'
      else {
        this.next = { total, parts }
        note = '还可分配 ¥' + B.money(total - used)
      }
    } catch (e) {
      note = e.message
    }
    this.setData({ note, valid: !!this.next })
  },
  save() {
    if (!this.next) return U.toast(this.data.note)
    if (
      getApp().update((b) => {
        b.budgets[this.data.month] = this.next
      })
    )
      U.back()
  },
  remove() {
    U.confirm(
      '移除本月预算？',
      '月度和分类上限将一并移除，已记的收支保持不变。',
      () => {
        if (
          getApp().update((b) => {
            delete b.budgets[this.data.month]
          })
        )
          U.back()
      },
      '移除',
      true,
    )
  },
})
