// 扩展设置按需创建，普通收支的存储格式和增量大小不变。
function empty() {
  return { templates: [], rules: [], assets: [], movements: [], refunds: [], goal: 0 }
}
function get(book) {
  return book.extras || empty()
}
function edit(book) {
  if (!book.extras) book.extras = empty()
  return book.extras
}
function dateText(d) {
  return d.toISOString().slice(0, 10)
}
function day(text, step = 1) {
  const d = new Date(text + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + step)
  return dateText(d)
}
// 固定首日锚点，防止短月份和闰年造成后续每期的日期漂移。
function anchored(start, at, period, offset) {
  const anchor = start.split('-').map(Number)
  const now = at.split('-').map(Number)
  const year = now[0] + (period === 'year' ? offset : 0)
  const month = period === 'year' ? anchor[1] : now[1] + offset
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return dateText(new Date(Date.UTC(year, month - 1, Math.min(anchor[2], last))))
}
function aligned(r) {
  if (r.next < r.start) return false
  if (r.period === 'day') return true
  if (r.period === 'week') return (Date.parse(r.next) - Date.parse(r.start)) % 604800000 === 0
  return ['month', 'year'].includes(r.period) && anchored(r.start, r.next, r.period, 0) === r.next
}
function nextDate(r) {
  if (r.period === 'day' || r.period === 'week') return day(r.next, r.period === 'day' ? 1 : 7)
  return anchored(r.start, r.next, r.period, 1)
}
function validate(book, refs) {
  const x = book.extras
  const { check, amount, indexById, cats, wallets, records, label, validDate } = refs
  const fields = (obj, list) => check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === list.length && list.every((k) => Object.prototype.hasOwnProperty.call(obj, k)))
  fields(x, Object.keys(empty()))
  check(x.goal === 0 || amount(x.goal), '储蓄目标超出范围')
  for (const k of ['templates', 'rules', 'assets', 'movements', 'refunds']) {
    check(Array.isArray(x[k]))
    indexById(x[k])
  }
  const note = (r) => typeof r.note === 'string' && r.note.length <= 80
  for (const k of ['templates', 'rules']) {
    const keys = ['id', 'title', 'kind', 'cat', 'method', 'value', 'note']
    if (k === 'rules') keys.push('period', 'start', 'next', 'auto', 'paused')
    for (const r of x[k]) {
      fields(r, keys)
      check(label(r.title, 16) && amount(r.value) && typeof r.cat === 'string' && typeof r.method === 'string' &&
        cats[r.cat] && cats[r.cat].kind === r.kind && wallets[r.method] && note(r), '请核对模板名称、金额、分类和支付方式')
      if (k === 'rules') check(r.id.length <= 35 && validDate(r.start) && validDate(r.next) &&
        aligned(r) && typeof r.auto === 'boolean' && typeof r.paused === 'boolean', '周期日期无效')
    }
  }
  const credits = new Set()
  for (const r of x.assets) {
    fields(r, ['id', 'type', 'initial'])
    check(wallets[r.id] && ['cash', 'bank', 'credit', 'other'].includes(r.type) &&
      Number.isSafeInteger(r.initial) && (r.initial === 0 || amount(Math.abs(r.initial))), '资产账户无效')
    if (r.type === 'credit') credits.add(r.id)
  }
  for (const r of x.movements) {
    fields(r, ['id', 'type', 'src', 'dest', 'date', 'value', 'note'])
    check(validDate(r.date) && note(r) && typeof r.dest === 'string' && wallets[r.dest], '账户流水无效')
    if (r.type === 'adjust') {
      check(r.src === '' && typeof r.value === 'number' && amount(Math.abs(r.value)), '调账金额无效')
    } else {
      check((r.type === 'transfer' || (r.type === 'repay' && credits.has(r.dest))) &&
        typeof r.src === 'string' && wallets[r.src] && r.src !== r.dest && amount(r.value), '请核对转出和转入账户')
    }
  }
  const totals = Object.create(null)
  for (const r of x.refunds) {
    fields(r, ['id', 'record', 'date', 'value', 'note'])
    const row = records[r.record]
    check(typeof r.record === 'string' && row && row.kind === 'out' && amount(r.value) && note(r) &&
      validDate(r.date) && r.date >= row.date, '退款须关联原支出，且不能早于支出日期')
    totals[r.record] = (totals[r.record] || 0) + r.value
    check(totals[r.record] <= row.value, '累计退款不能超过原支出')
  }
}
function refunded(book) {
  const totals = Object.create(null)
  for (const r of get(book).refunds) totals[r.record] = (totals[r.record] || 0) + r.value
  return totals
}
// 报表与预算按原支出月份冲减，原始账单金额不被改写。
function netRows(book, rows = book.records) {
  if (!book.extras || !book.extras.refunds.length) return rows
  const totals = refunded(book)
  return rows.map((r) => totals[r.id] && !r.returned
    ? { ...r, original: r.value, returned: totals[r.id], value: r.value - totals[r.id] } : r)
}
module.exports = { empty, get, edit, validate, nextDate, day, refunded, netRows }
