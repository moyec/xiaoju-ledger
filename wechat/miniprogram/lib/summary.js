const B = require('./book')
const { cash } = require('./ui')
const colors = [
  '#ffca45',
  '#ff937d',
  '#73d8c8',
  '#85b6fb',
  '#cca6f4',
  '#f2af66',
  '#8ec46e',
  '#f18cac',
  '#76bada',
  '#dda86e',
  '#aa95e9',
  '#9ecdc6',
]
const pct = (v, total) => (total ? Math.round((v / total) * 1000) / 10 : 0)
function progress(value, total) {
  const percent = pct(value, total)
  return { percent, fill: Math.min(100, percent), warning: !!total && value * 5 >= total * 4 }
}
function budgetView(book, m, sum, today = B.date()) {
  const b = book.budgets[m] || { total: 0, parts: {} }
  const cats = B.indexById(book.categories)
  const rows = Object.keys(b.parts).map((id, i) => {
    const v = sum.byCat[id] || 0,
      limit = b.parts[id]
    const prog = progress(v, limit),
      name = cats[id].name
    return {
      ...prog,
      id,
      name,
      icon: cats[id].icon,
      used: cash(book, v, true),
      limit: cash(book, limit, true),
      percent: Math.round(prog.percent),
      color: prog.warning ? '#ff8973' : colors[i % colors.length],
      hint: warning(name, v, limit, book),
    }
  })
  const amount = b.total - sum.out
  const current = today.slice(0, 7)
  const remainingDays = m < current ? 0 : B.days(m) - (m === current ? Number(today.slice(8)) - 1 : 0)
  return {
    remainingDays,
    daily: remainingDays ? cash(book, Math.floor(Math.max(0, amount) / remainingDays)) : '',
    active: b.total > 0,
    amount: cash(book, Math.abs(amount)),
    exceeded: amount < 0,
    limit: cash(book, b.total),
    ...progress(sum.out, b.total),
    rows,
    hints: b.total
      ? [warning('本月', sum.out, b.total, book)].concat(rows.map((r) => r.hint)).filter(Boolean)
      : [],
  }
}
function warning(name, v, total, book) {
  if (v * 5 < total * 4) return ''
  if (v > total) return name + '预算已超出 ' + cash(book, v - total) + ' 元'
  if (v === total) return name + '预算已用完'
  return name + '预算已用 ' + Math.floor((v / total) * 100) + '%'
}
function statistics(book, month, kind, sum, today) {
  const total = sum[kind]
  const ranked = book.categories
    .filter((c) => c.kind === kind && sum.byCat[c.id])
    .map((c) => ({ name: c.name, id: c.id, icon: c.icon, n: sum.byCat[c.id] }))
    .sort((a, b) => b.n - a.n)
  let start = 0
  const segments = []
  const list = ranked.map((r, i) => {
    const p = (r.n / total) * 100,
      angle = ((start + p / 2) * Math.PI) / 50
    const next = start + p,
      color = colors[i % colors.length]
    const edge = ranked.length > 1 ? Math.min(0.16, p / 10) : 0
    segments.push(
      color + ' ' + start + '% ' + (next - edge) + '%',
      '#fff ' + (next - edge) + '% ' + next + '%',
    )
    const item = {
      id: r.id,
      name: r.name,
      icon: r.icon,
      value: cash(book, r.n),
      color,
      percent: pct(r.n, total),
      width: p,
      show: p >= 5 && i < 9,
      angle: next,
      left: 50 + 39 * Math.sin(angle),
      top: 50 - 39 * Math.cos(angle),
    }
    start = next
    return item
  })
  const count =
    month === today.slice(0, 7)
      ? Math.max(
          Number(today.slice(8)),
          ...Object.keys(sum.byDate[kind]).map((d) => Number(d.slice(8))),
        )
      : B.days(month)
  const data = []
  for (let d = 1; d <= count; d++) {
    const date = month + '-' + B.pad(d)
    data.push({ date, amount: sum.byDate[kind][date] || 0 })
  }
  const peak = Math.max(4, ...data.map((d) => d.amount))
  const unit = Math.max(1, Math.pow(10, Math.floor(Math.log10(peak / 4))))
  const max = Math.ceil(peak / 4 / unit) * 4 * unit
  const step = 596 / Math.max(1, count - 1)
  const marks = [0, 1, 2, 3, 4].map((n) => {
    const amount = (max * (4 - n)) / 4
    return {
      id: n,
      top: n * 25,
      value: book.hide
        ? ''
        : amount >= 1000000
          ? Number((amount / 1000000).toFixed(1)) + '万'
          : B.money(amount, true),
    }
  })
  const labels = [0, Math.floor((count - 1) / 3), Math.floor((2 * (count - 1)) / 3), count - 1]
  const dots = data.map((d, i) => {
    const y = 164 * (1 - d.amount / max),
      dy = data[i + 1] ? (164 * (d.amount - data[i + 1].amount)) / max : 0
    return {
      date: d.date,
      x: step * i,
      y,
      width: Math.sqrt(step * step + dy * dy),
      angle: (Math.atan2(dy, step) * 180) / Math.PI,
      label: labels.includes(i) ? d.date.slice(5).replace('-', '/') : '',
    }
  })
  return {
    kind,
    label: kind === 'in' ? '收入' : '支出',
    total: cash(book, total),
    list,
    area:
      'polygon(0 100%,' +
      dots.map((d) => (d.x / 596) * 100 + '% ' + (d.y / 164) * 100 + '%').join(',') +
      ',100% 100%)',
    gradient: list.length ? 'conic-gradient(' + segments.join(',') + ')' : '#eee',
    dots,
    marks,
    step,
  }
}
module.exports = { budgetView, statistics }
