const B = require('./book')
const X = require('./extras')

// 同一本账本只排一次序。与首页、报表共用退款后的净金额，原始记录保持不变。
function prepare(book) {
  const cats = B.indexById(book.categories)
  const wallets = B.indexById(book.wallets)
  const rows = X.netRows(book).slice().sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
  return { rows, book, cats, wallets }
}

function monthRange(month) {
  return { start: month + '-01', end: month + '-' + B.pad(B.days(month)) }
}
function bound(text, fallback) {
  if (!text) return fallback
  return B.parse(text.replace(/^\.(?=\d)/, '0.'))
}
function filter(index, query, month) {
  const { book, rows, cats, wallets } = index
  let { start, end } = monthRange(month)
  if (query.scope === 'all') {
    start = '1900-01-01'
    end = '2199-12-31'
  } else if (query.scope === 'range') {
    start = query.start
    end = query.end
    B.check(B.validDate(start) && B.validDate(end), '请选择完整的起止日期')
    B.check(start <= end, '开始日期不能晚于结束日期')
  }
  // 金额隐藏时不使用金额作任何筛选，避免从匹配笔数推断金额。
  const min = book.hide ? 0 : bound(query.minimum, 0)
  const max = book.hide ? Infinity : bound(query.maximum, Infinity)
  B.check(min <= max, '最低金额不能高于最高金额')
  const key = (query.keyword || '').trim().toLowerCase()
  return rows.filter((r) => {
    if (r.date < start || r.date > end || (query.kind && query.kind !== r.kind) ||
        (query.cat && query.cat !== r.cat) || (query.method && query.method !== r.method) ||
        r.value < min || r.value > max) return false
    if (!key) return true
    const label = [r.note, cats[r.cat].name, wallets[r.method].name]
    if (!book.hide) label.push((r.value / 100).toFixed(2))
    return label.some((v) => v.toLowerCase().includes(key))
  })
}

module.exports = { prepare, monthRange, filter }
