const B = require('../../lib/book')
const U = require('../../lib/ui')
const Report = require('../../lib/report')
const Spaces = require('../../lib/spaces')
Page({
  ...U.basic(),
  data: { ui: {}, title: '收支报告', annual: false, dimension: 'categories', cat: 0, method: 0, info: {}, list: [], compare: [] },
  onLoad() {
    this.setData({ ui: U.layout(), month: getApp().month })
  },
  onShow() {
    if (!getApp().hasVip()) this.setData({ annual: false, dimension: 'categories', cat: 0, method: 0 })
    this.refresh()
  },
  refresh() {
    const app = getApp(), b = app.book, d = this.data
    const cats = [{ id: '', name: '全部分类' }, ...b.categories]
    const methods = [{ id: '', name: '全部账户' }, ...b.wallets]
    const info = Report.summarize(b, d.month, d.annual, (cats[d.cat] || cats[0]).id, (methods[d.method] || methods[0]).id)
    this.serial = (this.serial || 0) + 1
    this.setData({
      info, cats, methods, demo: app.demo, paid: app.hasVip(), book: Spaces.current(app),
      selected: d.annual ? d.month.slice(0, 4) + '年' : B.monthText(d.month),
      list: info[d.dimension], compare: [], compared: false, expanded: false, busy: false, picked: null,
    })
  },
  period(e) {
    const annual = e.currentTarget.dataset.kind === 'year'
    if (annual && !getApp().hasVip()) return U.memberPrompt('年度报告')
    this.setData({ annual })
    this.refresh()
  },
  month(e) {
    if (!B.validMonth(e.detail.value)) return
    this.setData({ month: e.detail.value })
    this.refresh()
  },
  step(e) {
    const n = Number(e.currentTarget.dataset.step)
    this.month({ detail: { value: Report.offset(this.data.month, n * (this.data.annual ? 12 : 1)) } })
  },
  dimension(e) {
    const dimension = e.currentTarget.dataset.kind
    if (dimension !== 'categories' && !getApp().hasVip()) return U.memberPrompt('按账户分析')
    this.setData({ dimension, list: this.data.info[dimension], expanded: false })
  },
  filter(e) {
    if (!getApp().hasVip()) return U.memberPrompt('多维筛选')
    this.setData({ [e.currentTarget.dataset.field]: Number(e.detail.value) })
    this.refresh()
  },
  reset() {
    this.setData({ cat: 0, method: 0 })
    this.refresh()
  },
  more() { this.setData({ expanded: !this.data.expanded }) },
  pick(e) { this.setData({ picked: this.data.info.trend[Number(e.currentTarget.dataset.index)] }) },
  showMonth() {
    if (!this.data.picked) return
    this.setData({ annual: false, month: this.data.picked.id })
    this.refresh()
  },
  compareBooks() {
    const app = getApp(), d = this.data, serial = this.serial
    if (d.busy || app.demo) return
    if (!app.hasVip()) return U.memberPrompt('跨账本比较')
    this.setData({ busy: true })
    app.member.call('GET', '/reports/compare?from=' + d.info.start + '&to=' + d.info.end)
      .then((rows) => {
        if (this.serial === serial) this.setData({ compared: true,
          compare: rows.map((r) => ({ id: r.id, title: r.title, count: r.count,
            income: U.cash(app.book, r.income), out: U.cash(app.book, r.expense) })),
        })
      })
      .catch((e) => U.toast(e.message))
      .finally(() => { if (this.serial === serial) this.setData({ busy: false }) })
  },
})
