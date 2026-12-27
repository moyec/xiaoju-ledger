const B = require('./book')
const X = require('./extras')
const types = { cash: '现金', bank: '银行卡', credit: '信用账户', other: '电子钱包' }
const actions = { transfer: '账户转账', repay: '信用还款', adjust: '余额调整' }
function defaultType(wallet) {
  if (wallet.name.includes('信用')) return 'credit'
  if (wallet.name.includes('银行')) return 'bank'
  if (wallet.name.includes('现金')) return 'cash'
  if (wallet.id === 'p2') return 'bank'
  if (wallet.id === 'p3') return 'cash'
  return 'other'
}

// 账户按实际收付日计算余额。预算和消费统计另按原支出日冲减，避免跨月退款被计为收入。
function balance(book, asOf = '2199-12-31') {
  const x = X.get(book), config = B.indexById(x.assets)
  const rows = book.wallets.map((wallet) => {
    const a = config[wallet.id] || { type: defaultType(wallet), initial: 0 }
    return { ...wallet, type: a.type, label: types[a.type], initial: a.initial, balance: a.initial }
  })
  const index = B.indexById(rows)
  const methods = Object.create(null)
  for (const row of book.records) {
    if (row.date > asOf) continue
    methods[row.id] = row.method
    index[row.method].balance += row.kind === 'in' ? row.value : -row.value
  }
  for (const refund of x.refunds) {
    if (refund.date <= asOf) index[methods[refund.record]].balance += refund.value
  }
  for (const move of x.movements) {
    if (move.date > asOf) continue
    if (move.src) index[move.src].balance -= move.value
    index[move.dest].balance += move.value
  }
  let assets = 0, debt = 0
  for (const row of rows) {
    if (row.balance < 0) debt -= row.balance
    else assets += row.balance
  }
  return { rows, assets, debt, net: assets - debt }
}
function setAccount(book, id, name, type, initial, icon) {
  const x = X.edit(book), wallet = book.wallets.find((w) => w.id === id)
  B.check(name && name.length <= 8 && !book.wallets.some((v) => v.id !== id && v.name === name), '请填写不重复的账户名称')
  if (!wallet) {
    B.check(!id, '账户已不存在')
    id = B.id()
    book.wallets.push({ id, name, enabled: true, ...(icon ? { icon } : {}) })
  } else {
    wallet.name = name
    if (icon) wallet.icon = icon
  }
  const asset = { id, type, initial }
  const i = x.assets.findIndex((v) => v.id === id)
  if (i < 0) x.assets.push(asset)
  else x.assets[i] = asset
}
function move(book, item) {
  const x = X.edit(book)
  if (item.type === 'repay') {
    const credit = balance(book, item.date).rows.find((w) => w.id === item.dest)
    B.check(credit && credit.type === 'credit', '请先设置一个信用账户')
    B.check(credit.balance < 0 && item.value <= -credit.balance, '还款金额不能超过当天欠款')
  }
  x.movements.push({ ...item, id: B.id() })
}
function refund(book, record, value, date, note) {
  const row = book.records.find((r) => r.id === record)
  B.check(row && row.kind === 'out', '仅支出可记录退款')
  const left = row.value - (X.refunded(book)[record] || 0)
  B.check(value > 0 && value <= left, '退款金额不能超过可退金额')
  B.check(B.validDate(date) && date >= row.date, '退款日期不能早于支出')
  X.edit(book).refunds.push({ id: B.id(), record, value, date, note })
}
function entries(book, id) {
  const x = X.get(book)
  const cats = B.indexById(book.categories), wallets = B.indexById(book.wallets)
  const records = B.indexById(book.records)
  const list = []
  for (const row of book.records) {
    if (row.method !== id) continue
    list.push({ id: row.id, source: 'detail', date: row.date, time: row.time,
      text: row.note || cats[row.cat].name, delta: row.kind === 'in' ? row.value : -row.value })
  }
  for (const r of x.refunds) {
    if (records[r.record].method !== id) continue
    list.push({ id: r.id, date: r.date, text: '退款 · ' + (r.note || cats[records[r.record].cat].name),
      delta: r.value, source: 'refund', record: r.record })
  }
  for (const m of x.movements) {
    if (id && m.dest !== id && m.src !== id) continue
    const target = (m.src ? wallets[m.src].name + ' → ' : '') + wallets[m.dest].name
    list.push({ id: m.id, date: m.date, text: actions[m.type] + ' · ' + target, note: m.note,
      source: 'move', delta: m.src && m.src === id ? -m.value : m.value })
  }
  return list.reverse().sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')))
}
module.exports = { types, actions, defaultType, balance, setAccount, move, refund, entries }
