const B = require('../../lib/book')
const U = require('../../lib/ui')
const Recovery = require('../../lib/recovery')
const Search = require('../../lib/search')
const Entry = require('../../lib/entry')

// 每次渲染 40 笔，最多保留一页，避免多年账单一次性塞进视图层。
const PAGE_SIZE = 200
const STEP = 40
const defaults = {
  keyword: '', cat: '', kind: '', date: '', type: 0, method: '', minimum: '', maximum: '', scope: 'month',
}
function options(list, name) {
  return [{ id: '', name }].concat(list.map((v) => ({ id: v.id, name: v.name + (v.enabled ? '' : '（停用）') })))
}
Page({
  ...U.basic(),
  ...Recovery.undoBar(),
  data: {
    ui: {}, ...defaults, calendar: false, showPayment: true,
    week: ['日', '一', '二', '三', '四', '五', '六'],
    types: ['全部收支', '支出', '收入'],
    typesMap: ['', 'out', 'in'],
    scopes: [{ id: 'month', name: '所选月份' }, { id: 'all', name: '全部月份' }, { id: 'range', name: '自选日期' }],
  },
  onLoad(query) {
    const type = Math.max(0, this.data.typesMap.indexOf(query.kind))
    this.setData({
      ui: U.layout(), type, kind: this.data.typesMap[type], cat: query.cat || '',
      calendar: !!query.calendar, title: query.calendar ? '记账日历' : '查找账单',
      date: B.validDate(query.date) ? query.date : '', ...Search.monthRange(getApp().month),
    })
  },
  onShow() {
    const app = getApp()
    if (this.data.date && this.data.date.slice(0, 7) !== app.month) this.setData({ date: '' })
    // 从账单详情返回且账本未变时保持原页、加载位置和筛选结果。
    if (!this.index || this.index.book !== app.book || this.data.month !== app.month || this.today !== app.today())
      this.refresh()
    this.showUndo()
  },
  refresh() {
    const app = getApp(), b = app.book, m = app.month, d = this.data
    if (!this.index || this.index.book !== b) this.index = Search.prepare(b)
    const cats = options(b.categories.filter((c) => !d.kind || d.kind === c.kind), '全部分类')
    const methods = options(b.wallets, '全部支付方式')
    const catIndex = Math.max(0, cats.findIndex((c) => c.id === d.cat))
    const methodIndex = Math.max(0, methods.findIndex((w) => w.id === d.method))
    const filter = { cat: cats[catIndex].id, method: methods[methodIndex].id }
    if (b.hide) Object.assign(filter, { minimum: '', maximum: '' })
    let rows = [], invalid = ''
    try { rows = Search.filter(this.index, { ...d, ...filter }, m) }
    catch (err) { invalid = err.message }
    const today = app.today(), cells = []
    if (d.calendar) {
      const marks = new Set(rows.map((r) => r.date))
      const offset = new Date(+m.slice(0, 4), Number(m.slice(5)) - 1, 1).getDay()
      for (let i = 0; i < offset; i++) cells.push({ id: 'empty' + i })
      for (let i = 1; i <= B.days(m); i++) {
        const date = m + '-' + B.pad(i)
        cells.push({ id: date, date, day: i, marked: marks.has(date), today: date === today })
      }
    }
    this.rows = d.date ? rows.filter((r) => r.date === d.date) : rows
    const a = B.aggregate(this.rows)
    const addDate = Entry.entryDate(d.scope === 'month' ? m : '', today, d.date)
    this.today = today
    this.setData({
      ...U.monthData(m), ...filter, cats, catIndex, methods, methodIndex, cells, invalid, hidden: b.hide,
      total: this.rows.length, income: U.cash(b, a.in), out: U.cash(b, a.out), addDate,
      addLabel: d.date ? '给这天补记' : addDate < today ? '补记 ' + B.shortDate(addDate) : '记一笔',
    })
    this.showPage(0)
  },
  showPage(page) {
    this.offset = page * PAGE_SIZE
    this.limit = this.offset
    this.setData({ resultPage: page + 1, resultPages: Math.ceil(this.rows.length / PAGE_SIZE) })
    this.loadMore()
  },
  turn(e) {
    const page = this.data.resultPage - 1 + Number(e.currentTarget.dataset.step)
    if (page < 0 || page >= this.data.resultPages) return
    this.showPage(page)
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  loadMore() {
    const end = Math.min(this.rows.length, this.offset + PAGE_SIZE)
    this.limit = Math.min(this.limit + STEP, end)
    const groups = B.describe(getApp().book, this.rows.slice(this.offset, this.limit), getApp().today())
    if (this.data.scope !== 'month') {
      for (const day of groups) day.short = day.date.slice(0, 4) + '年' + day.short
    }
    this.setData({ groups, more: this.limit < end })
  },
  onReachBottom() { if (this.data.more) this.loadMore() },
  change(patch) {
    this.setData(patch)
    this.refresh()
  },
  monthChanged(e) {
    getApp().month = e.detail.value
    this.change({ date: '', scope: 'month', ...Search.monthRange(e.detail.value) })
  },
  scopeChanged(e) {
    const scope = e.currentTarget.dataset.id
    if (scope === this.data.scope) return
    this.change({ scope, date: '', calendar: false, title: '查找账单' })
  },
  fieldChanged(e) {
    const field = e.currentTarget.dataset.field
    if (['start', 'end', 'minimum', 'maximum', 'keyword'].includes(field)) this.change({ [field]: e.detail.value })
  },
  clear() { this.change({ ...defaults, ...Search.monthRange(getApp().month) }) },
  typeChanged(e) {
    const type = Number(e.detail.value)
    this.change({ type, kind: this.data.typesMap[type], cat: '' })
  },
  catChanged(e) { this.change({ cat: this.data.cats[e.detail.value].id }) },
  methodChanged(e) { this.change({ method: this.data.methods[e.detail.value].id }) },
  day(e) {
    const date = e.currentTarget.dataset.date
    if (date) this.change({ date: date === this.data.date ? '' : date })
  },
  calendar() {
    const calendar = !this.data.calendar
    this.change({ calendar, scope: 'month', date: '', title: calendar ? '记账日历' : '查找账单' })
  },
  detail(e) { U.open('detail', { id: e.currentTarget.dataset.id }) },
  add() { U.open('record', { date: this.data.addDate, kind: this.data.kind }) },
})
