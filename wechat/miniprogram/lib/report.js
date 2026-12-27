const B = require('./book')
const X = require('./extras')
const WalletIcons = require('./wallet-icons')
const { cash } = require('./ui')

function offset(month, n) {
  const date = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + n, 1)
  return B.date(date).slice(0, 7)
}
function pct(value, total) {
  return total ? Math.round(value * 1000 / total) / 10 : null
}
function percent(book, n) { return n == null || book.hide ? '—' : n + '%' }
function compare(book, now, last) {
  if (book.hide) return '••••'
  if (now === last) return '持平'
  return (now > last ? '多 ' : '少 ') + B.money(Math.abs(now - last), true) + ' 元'
}
function summarize(book, month, annual = false, cat = '', method = '') {
  const year = month.slice(0, 4)
  const start = annual ? year + '-01' : month
  const end = annual ? year + '-12' : month
  const prior = offset(start, annual ? -12 : -1)
  const thisPeriod = [], lastPeriod = []
  const byMethod = Object.create(null)
  const months = Array.from({ length: annual ? 12 : 1 }, (_, i) => ({
    id: offset(start, i), income: 0, expense: 0, label: i + 1,
  }))
  const byMonth = Object.fromEntries(months.map((m) => [m.id, m]))
  for (const row of X.netRows(book)) {
    if ((cat && row.cat !== cat) || (method && row.method !== method)) continue
    const m = row.date.slice(0, 7)
    if (m >= prior && m < start) lastPeriod.push(row)
    if (!byMonth[m]) continue
    thisPeriod.push(row)
    if (row.kind === 'in') byMonth[m].income += row.value
    else {
      byMonth[m].expense += row.value
      byMethod[row.method] = (byMethod[row.method] || 0) + row.value
    }
  }
  const now = B.aggregate(thisPeriod), last = B.aggregate(lastPeriod)
  const max = Math.max(1, ...months.map((m) => Math.max(m.income, m.expense)))
  let budget = 0, spent = 0
  const trend = months.map((m) => {
    if (!cat && !method && book.budgets[m.id]) {
      budget += book.budgets[m.id].total
      spent += m.expense
    }
    return { id: m.id, label: m.label, income: m.income * 100 / max, expense: m.expense * 100 / max,
      amount: cash(book, m.expense), received: cash(book, m.income) }
  })
  const rank = (items, data, prefix = '') => items.filter((v) => data[v.id] > 0)
    .sort((a, b) => data[b.id] - data[a.id])
    .map((v) => ({ id: v.id, name: v.name, icon: prefix + v.icon, amount: cash(book, data[v.id]),
      fill: Math.max(0, Math.min(100, pct(data[v.id], now.out))) }))
  const categories = rank(book.categories.filter((c) => c.kind === 'out'), now.byCat)
  const wallets = rank(WalletIcons.displayList(book), byMethod, 'pay-')
  return {
    start, end, count: thisPeriod.length, days: now.days,
    out: cash(book, now.out), income: cash(book, now.in), net: cash(book, now.net),
    lastOut: compare(book, now.out, last.out), lastIn: compare(book, now.in, last.in),
    saving: percent(book, pct(now.net, now.in)), usage: percent(book, pct(spent, budget)),
    budget: cash(book, budget), hasBudget: !!budget,
    trend, categories, wallets, previous: annual ? '上年' : '上月',
  }
}
module.exports = { offset, summarize }
