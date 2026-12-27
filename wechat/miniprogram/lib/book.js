// All stored monetary amounts are integer fen. Dates are local civil dates.
const X = require('./extras')
const WalletIcons = require('./wallet-icons')
const { parse, sum, press } = require('./calculator')
const MAX = 9999999999
const seeds = {
  out: [
    'food:餐饮',
    'shopping:购物',
    'transit:交通',
    'coffee:咖啡',
    'home:居住',
    'play:娱乐',
    'daily:日用',
    'medical:医疗',
    'book:学习',
    'trip:旅行',
    'sport:运动',
    'other:其他',
  ],
  in: ['salary:工资', 'wallet:奖金', 'gift:红包', 'refund:退款', 'side:兼职', 'misc:其他'],
}
const incomeIcons = { gift: 'trip', refund: 'shopping', side: 'book', misc: 'other' }
const icons = seeds.out.map((s) => s.split(':')[0]).concat(['salary', 'wallet'])
function empty() {
  const categories = []
  for (const kind of ['out', 'in']) {
    seeds[kind].forEach((s) => {
      const [id, name] = s.split(':')
      categories.push({ id, name, icon: incomeIcons[id] || id, kind, enabled: true })
    })
  }
  const wallets = WalletIcons.choices.slice(0, 4).map(({ name, id }, index) => ({
    id: 'p' + index, name, enabled: true, icon: id,
  }))
  return { version: 1, name: '小橘同学', hide: false, categories, wallets, records: [], budgets: {} }
}
let serial = 0
function id() {
  return (
    'j' + Date.now().toString(36) + (++serial).toString(36) + Math.random().toString(36).slice(2, 8)
  )
}
function pad(n) {
  return ('0' + n).slice(-2)
}
function date(d = new Date()) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}
function now(d = new Date()) {
  return pad(d.getHours()) + ':' + pad(d.getMinutes())
}
function days(m) {
  return new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate()
}
function validMonth(m) {
  return typeof m === 'string' && /^(19|20|21)\d\d-(0[1-9]|1[0-2])$/.test(m)
}
function validDate(d) {
  return (
    typeof d === 'string' &&
    validMonth(d.slice(0, 7)) &&
    /^-\d\d$/.test(d.slice(7)) &&
    +d.slice(8) > 0 &&
    +d.slice(8) <= days(d)
  )
}
function monthText(m) {
  return m.slice(0, 4) + '年' + Number(m.slice(5, 7)) + '月'
}
function shortDate(d) {
  return Number(d.slice(5, 7)) + '月' + Number(d.slice(8)) + '日'
}
function dayName(d, today = date()) {
  if (d === today) return '今天'
  const [y, m, v] = today.split('-').map(Number)
  if (date(new Date(y, m - 1, v - 1)) === d) return '昨天'
  const [yy, mm, dd] = d.split('-').map(Number)
  return '周' + '日一二三四五六'[new Date(yy, mm - 1, dd).getDay()]
}
function money(v, trim = false) {
  const a = Math.abs(v)
  return (
    (v < 0 ? '-' : '') +
    String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
    (trim && a % 100 === 0 ? '' : '.' + pad(a % 100))
  )
}
function check(condition, message = '账本格式不正确，请核对备份文件') {
  if (!condition) throw Error(message)
}
function label(s, n) {
  return typeof s === 'string' && s.trim().length > 0 && s.length <= n
}
function identifier(s) {
  return typeof s === 'string' && /^[a-zA-Z][a-zA-Z\d_]{0,47}$/.test(s) && !(s in Object.prototype)
}
function amount(n) {
  return Number.isSafeInteger(n) && n > 0 && n <= MAX
}
function indexById(list) {
  const byId = Object.create(null)
  for (const x of list) {
    check(x && identifier(x.id) && !byId[x.id])
    byId[x.id] = x
  }
  return byId
}
function validate(book) {
  check(book && book.version === 1, '仅支持小橘记一笔第 1 版备份')
  check(label(book.name, 12) && typeof book.hide === 'boolean')
  check(Array.isArray(book.categories) && Array.isArray(book.wallets) && Array.isArray(book.records))
  const cats = indexById(book.categories),
    wallets = indexById(book.wallets)
  for (const item of book.categories.concat(book.wallets)) {
    check(label(item.name, 8) && typeof item.enabled === 'boolean')
  }
  for (const w of book.wallets) check(w.icon === undefined || WalletIcons.valid(w.icon), '支付方式图标无效')
  for (const c of book.categories) check(['in', 'out'].includes(c.kind) && icons.includes(c.icon))
  for (const kind of ['out', 'in'])
    check(
      book.categories.some((c) => c.kind === kind && c.enabled),
      '收支各至少保留一个可用分类',
    )
  check(
    book.wallets.some((w) => w.enabled),
    '请至少保留一种支付方式',
  )
  check(book.budgets && typeof book.budgets === 'object' && !Array.isArray(book.budgets))
  for (const m of Object.keys(book.budgets)) {
    const b = book.budgets[m]
    check(
      validMonth(m) &&
        b &&
        amount(b.total) &&
        b.parts &&
        typeof b.parts === 'object' &&
        !Array.isArray(b.parts),
      '请填写有效的月预算',
    )
    let total = 0
    for (const k of Object.keys(b.parts)) {
      check(cats[k] && cats[k].kind === 'out' && amount(b.parts[k]), '分类预算无效')
      total += b.parts[k]
    }
    check(total <= b.total, '分类预算合计不能超过月总预算')
  }
  const records = indexById(book.records)
  for (const r of book.records) {
    check(
      validDate(r.date) && typeof r.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time),
      '日期或时间无效',
    )
    check(
      amount(r.value) &&
        identifier(r.cat) &&
        identifier(r.method) &&
        cats[r.cat] &&
        cats[r.cat].kind === r.kind &&
        wallets[r.method],
      '账单金额、分类或支付方式无效',
    )
    check(typeof r.note === 'string' && r.note.length <= 80, '备注不能超过 80 个字')
  }
  if (book.extras !== undefined) X.validate(book, { check, amount, indexById, cats, wallets, records, label, validDate })
  return book
}
// 手动导入时拒绝服务端不识别的字段，避免错误文件覆盖整本或把附加内容带入同步。
function validateBackup(book) {
  validate(book)
  const fields = (value, allowed) => check(Object.keys(value).every((key) => allowed.includes(key)))
  fields(book, ['version', 'name', 'hide', 'categories', 'wallets', 'records', 'budgets', 'extras'])
  for (const c of book.categories) fields(c, ['id', 'name', 'kind', 'icon', 'enabled'])
  for (const w of book.wallets) fields(w, ['id', 'name', 'enabled', 'icon'])
  for (const r of book.records) fields(r, ['id', 'kind', 'value', 'cat', 'method', 'date', 'time', 'note'])
  for (const key of Object.keys(book.budgets)) fields(book.budgets[key], ['total', 'parts'])
  return book
}
function inMonth(book, month) {
  return X.netRows(book, book.records.filter((r) => r.date.slice(0, 7) === month))
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
}
function describe(book, rows, today = date()) {
  const cats = indexById(book.categories),
    wallets = indexById(WalletIcons.displayList(book)),
    groups = []
  for (const r of X.netRows(book, rows)) {
    const c = cats[r.cat]
    let group = groups[groups.length - 1]
    if (!group || group.date !== r.date) {
      group = { date: r.date, label: dayName(r.date, today), short: shortDate(r.date), rows: [] }
      groups.push(group)
    }
    group.rows.push({
      id: r.id,
      kind: r.kind,
      title: (r.note || c.name) + (r.returned ? (r.value ? ' · 已退部分' : ' · 已全退') : ''),
      time: r.time,
      icon: c.icon,
      category: c.name,
      payment: wallets[r.method].name,
      paymentIcon: wallets[r.method].icon,
      method: r.method,
      value: book.hide ? '••••' : (r.kind === 'in' ? '+' : '-') + money(r.value),
    })
  }
  return groups
}
function aggregate(rows) {
  const a = { out: 0, in: 0, net: 0, byCat: {}, byDate: { in: {}, out: {} }, days: 0 }
  const unique = new Set()
  for (const r of rows) {
    a[r.kind] += r.value
    a.byCat[r.cat] = (a.byCat[r.cat] || 0) + r.value
    const dates = a.byDate[r.kind]
    dates[r.date] = (dates[r.date] || 0) + r.value
    unique.add(r.date)
  }
  a.net = a.in - a.out
  a.days = unique.size
  return a
}
function upsert(book, record) {
  const i = book.records.findIndex((x) => x.id === record.id)
  if (i < 0) book.records.unshift(record)
  else book.records[i] = record
}
function csv(book, month) {
  const cats = indexById(book.categories),
    wallets = indexById(book.wallets)
  const cell = (s) => '"' + (/^[\s]*[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"'
  const records = inMonth(book, month).map((r) =>
    [
      r.date,
      r.time,
      r.kind === 'in' ? '收入' : '支出',
      cell(cats[r.cat].name),
      (r.value / 100).toFixed(2),
      cell(wallets[r.method].name),
      cell(r.note + (r.returned ? '（原支出 ' + money(r.original) + '，退款 ' + money(r.returned) + '）' : '')),
    ].join(','),
  )
  return '\uFEFF日期,时间,类型,分类,金额（元）,支付方式,备注\r\n' + records.join('\r\n')
}
module.exports = {
  empty,
  icons,
  id,
  pad,
  date,
  now,
  days,
  validMonth,
  validDate,
  monthText,
  shortDate,
  dayName,
  money,
  parse,
  sum,
  press,
  check,
  validate,
  validateBackup,
  indexById,
  inMonth,
  describe,
  aggregate,
  upsert,
  csv,
}
