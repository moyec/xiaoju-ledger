const B = require('./book')
const X = require('./extras')
const W = require('./wallet-icons')
const F = require('./finance')
const defaultCats = new Set(B.empty().categories.map((c) => c.id))

// 内置项按 ID 识别，改名或排序不改变其身份。自建项即使排到第一也可以删除。
function fixed(payment, id) {
  return payment ? W.builtin(id) : defaultCats.has(id)
}

function save(book, { payment, kind, editing, name, icon }) {
  const list = payment ? book.wallets : book.categories
  name = name.trim()
  B.check(name && name.length <= 8, '请填写 1 到 8 个字的名称')
  B.check(payment ? W.valid(icon) : B.icons.includes(icon), '请选择图标')
  B.check(!list.some((item) => item.id !== editing && (payment || item.kind === kind) && item.name === name),
    '名称已存在，请检查停用项')
  if (editing) {
    const item = list.find((v) => v.id === editing)
    B.check(item && (payment || item.kind === kind), '找不到原来的项目，请重新选择')
    item.name = name
    item.icon = icon
  } else {
    const item = { id: B.id(), name, enabled: true, icon }
    if (!payment) item.kind = kind
    list.push(item)
  }
}

function listFor(book, payment) {
  return payment ? book.wallets : book.categories
}

// 转账双方不能合并成同一账户，已有还款必须仍指向信用账户。
function possibleTargets(list, item, payment, extras, related, opening) {
  const assets = B.indexById(extras.assets)
  const blocked = new Set()
  let repayment = false
  for (const move of related) {
    blocked.add(move.src === item.id ? move.dest : move.src)
    if (move.type === 'repay' && move.dest === item.id) repayment = true
  }
  return list.filter((to) => {
    if (to.id === item.id || !to.enabled) return false
    if (!payment) return to.kind === item.kind
    const asset = assets[to.id]
    return !blocked.has(to.id) && (!repayment || (asset && asset.type === 'credit')) &&
      Math.abs(opening + (asset ? asset.initial : 0)) <= 9999999999
  })
}

// 删除前统计影响。只显示引用数量，不展示历史金额、备注或隐藏数据。
function removal(book, payment, id, recent = []) {
  const list = listFor(book, payment)
  const item = list.find((v) => v.id === id)
  B.check(item && !fixed(payment, id), '内置项不能删除，如不使用可以停用')
  B.check(list.some((v) => v.id !== id && v.enabled && (payment || v.kind === item.kind)),
    payment ? '请先启用另一种支付方式' : '请先启用另一个同类分类')
  const extras = X.get(book)
  const refers = (r) => (payment ? r.method : r.cat) === id
  const asset = payment && extras.assets.find((a) => a.id === id)
  const opening = asset ? asset.initial : 0
  const related = payment ? extras.movements.filter((m) => m.src === id || m.dest === id) : []
  const uses = [
    [book.records.filter(refers).length, '笔账单'],
    [payment ? 0 : Object.values(book.budgets).filter((m) => m.parts[id]).length, '个月的分类预算'],
    [extras.templates.filter(refers).length, '个快捷模板'],
    [extras.rules.filter(refers).length, '条周期规则'],
    [related.length, '笔账户变动'],
    [recent.filter((r) => refers(r.record)).length, '笔最近删除的账单'],
  ].filter(([count]) => count > 0).map(([count, unit]) => count + ' ' + unit)
  if (opening) uses.push('账户期初金额')
  const targets = possibleTargets(list, item, payment, extras, related, opening)
  return { item, uses, targets }
}

function mergeAccounts(book, id, target) {
  if (!book.extras) return
  const x = book.extras
  const old = x.assets.find((a) => a.id === id)
  if (old && old.initial) {
    let receiving = x.assets.find((a) => a.id === target.id)
    if (!receiving) {
      receiving = { id: target.id, initial: 0, type: F.defaultType(target) }
      x.assets.push(receiving)
    }
    receiving.initial += old.initial
  }
  x.assets = x.assets.filter((a) => a.id !== id)
  for (const move of x.movements) {
    if (move.src === id) move.src = target.id
    if (move.dest === id) move.dest = target.id
  }
}

// 在 app.update 的副本上做一次原子变更。原记录的 ID、金额、日期和退款关系均不变。
function remove(book, payment, id, replacement, recent = []) {
  const { targets, uses } = removal(book, payment, id, recent)
  const target = targets.find((v) => v.id === replacement)
  B.check(!uses.length || target, payment ? '请选择可用的接收账户' : '请选择同类型的替代分类')
  const x = X.get(book)
  const field = payment ? 'method' : 'cat'
  for (const list of [book.records, x.templates, x.rules]) {
    for (const r of list) if (r[field] === id) r[field] = target.id
  }
  if (payment) {
    mergeAccounts(book, id, target)
  } else {
    for (const { parts } of Object.values(book.budgets)) {
      if (!parts[id]) continue
      parts[target.id] = (parts[target.id] || 0) + parts[id]
      delete parts[id]
    }
  }
  const list = listFor(book, payment)
  list.splice(list.findIndex((v) => v.id === id), 1)
}

module.exports = { fixed, save, removal, remove }
