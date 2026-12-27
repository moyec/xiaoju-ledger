const B = require('./book')
const X = require('./extras')
const LIMIT = 500
const fields = ['name', 'hide', 'categories', 'wallets', 'budgets']

// 对象键顺序无关，数组顺序决定账单及分类的显示顺序。
function same(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && same(a[key], b[key]))
}

function settings(book) {
  const { name, hide, categories, wallets, budgets } = book
  const data = { name, hide, categories, wallets, budgets }
  if (book.extras) data.extras = book.extras
  return data
}

// 同一笔多次修改只发送最终值。离线新增又删除的流水不会到达云端。
function diff(base, book) {
  const before = B.indexById(base.records)
  const upserts = []
  const deletes = []
  let previous = 0
  for (let i = 0; i < book.records.length; i++) {
    const entry = book.records[i]
    if (before[entry.id]) {
      while (previous < base.records.length && base.records[previous].id !== entry.id) previous++
      // 已有流水发生整体重排时需要一个新的完整基准。
      if (previous === base.records.length) return null
      previous++
    }
    if (!same(entry, before[entry.id])) upserts.push({ entry, index: before[entry.id] ? -1 : i })
    delete before[entry.id]
  }
  for (const id of Object.keys(before)) deletes.push(id)
  if (upserts.length + deletes.length > LIMIT) return null
  return { upserts, deletes, settings: same(settings(book), settings(base)) ? null : settings(book) }
}

function empty(patch) {
  return !patch.upserts.length && !patch.deletes.length && !patch.settings
}

// 先取出变动过的编号，再按最终下标一次性组装，避免移动每一笔时反复复制数组。
function apply(base, patch) {
  const { upserts, deletes, settings: next } = patch
  B.check(Array.isArray(upserts) && Array.isArray(deletes) && upserts.length + deletes.length <= LIMIT,
    '云端变更列表异常')
  const changed = new Set()
  for (const id of deletes) {
    B.check(typeof id === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(id) && !changed.has(id))
    changed.add(id)
  }
  let previous = -1
  for (const item of upserts) {
    B.check(item && item.entry && !changed.has(item.entry.id) &&
      Number.isSafeInteger(item.index) && item.index > previous, '云端账单位置异常')
    changed.add(item.entry.id)
    previous = item.index
  }
  const rest = base.records.filter((row) => !changed.has(row.id))
  const records = []
  let i = 0, j = 0
  B.check(previous < rest.length + upserts.length, '云端账单位置越界')
  while (i < rest.length || j < upserts.length) {
    if (j < upserts.length && upserts[j].index === records.length) records.push(upserts[j++].entry)
    else records.push(rest[i++])
  }
  if (next !== null) {
    B.check(next && Object.keys(next).length === fields.length + (next.extras ? 1 : 0) && fields.every((k) =>
      Object.prototype.hasOwnProperty.call(next, k)), '云端设置不完整')
  }
  const result = { ...base, ...next, records }
  if (next && !next.extras) delete result.extras
  return B.validateBackup(result)
}

// 冲突清单只含定位信息。账单内容在用户点开单笔对比时才读取。
const names = { date: '日期', time: '时间', kind: '收支类型', cat: '分类', method: '支付方式', value: '金额', note: '备注' }
function describe(old, left, right) {
  const row = old || left || right
  let difference
  if (!left) difference = old ? '本机已删除，云端已修改' : '仅云端有这笔账单'
  else if (!right) difference = old ? '本机已修改，云端已删除' : '仅本机有这笔账单'
  else difference = Object.keys(names).filter((k) => left[k] !== right[k]).map((k) => names[k]).join('、') + '不同'
  return { id: row.id, when: row.date + ' ' + row.time, difference, noLocal: !left, noRemote: !right }
}
function validSide(side) { return side === 'local' || side === 'remote' }
function verify(choices, rows, hasSettings) {
  const picks = choices && choices.rows
  B.check(picks && typeof picks === 'object' && !Array.isArray(picks) &&
    Object.keys(picks).length === rows.length && rows.every((r) =>
      Object.prototype.hasOwnProperty.call(picks, r.id) && validSide(picks[r.id])),
  '请为每笔差异选择要保留的版本')
  B.check(hasSettings ? validSide(choices.settings) : !choices.settings, '请核对设置选择')
}

// 同一编号两端都改且结果不同时才需要选择。undefined 代表删除，也参与三方比较。
function merge(base, local, remote, choice) {
  const conflicts = { count: 0, settings: [], rows: [], examples: [] }
  const individual = choice && typeof choice === 'object'
  B.check(!choice || individual || validSide(choice), '请选择有效的合并方式')
  function choose(old, left, right, field) {
    if (same(left, right) || same(right, old)) return left
    if (same(left, old)) return right
    if (field) conflicts.settings.push(field)
    else {
      conflicts.count++
      conflicts.rows.push(describe(old, left, right))
    }
    let side = choice
    if (individual) side = field ? choice.settings : choice.rows && choice.rows[(left || right).id]
    return side === 'remote' ? right : left
  }
  const result = { version: 1, budgets: {}, records: [] }
  for (const k of ['name', 'hide', 'categories', 'wallets']) {
    result[k] = choose(base[k], local[k], remote[k], k)
  }
  const months = new Set([...Object.keys(base.budgets), ...Object.keys(local.budgets), ...Object.keys(remote.budgets)])
  for (const m of months) {
    const amount = choose(base.budgets[m], local.budgets[m], remote.budgets[m], m)
    if (amount) result.budgets[m] = amount
  }

  // 逐项合并不同设备新增的模板、规则、转账和退款，避免用一端的整张列表覆盖另一端。
  if (local.extras || remote.extras) {
    const x = result.extras = X.empty()
    const b = X.get(base), l = X.get(local), r = X.get(remote)
    x.goal = choose(b.goal, l.goal, r.goal, 'goal')
    for (const k of ['templates', 'rules', 'assets', 'movements', 'refunds']) {
      const ob = B.indexById(b[k]), ol = B.indexById(l[k]), or = B.indexById(r[k])
      for (const id of new Set(r[k].concat(l[k]).map((v) => v.id))) {
        const value = choose(ob[id], ol[id], or[id], k)
        if (value) x[k].push(value)
      }
    }
  }
  const old = B.indexById(base.records)
  const left = B.indexById(local.records)
  const right = B.indexById(remote.records)
  const picked = Object.create(null)
  for (const id of new Set([...Object.keys(left), ...Object.keys(right)])) {
    picked[id] = choose(old[id], left[id], right[id])
  }
  conflicts.examples = conflicts.rows.slice(0, 3)
  if (individual) verify(choice, conflicts.rows, conflicts.settings.length > 0)
  result.records = assemble(local, remote, picked, right)
  return { book: result, conflicts }
}

function assemble(local, remote, picked, right) {
  const result = []
  // 云端顺序保持不变，本机独有的新增或恢复项跟随其前一笔仍存在的账单。
  const following = Object.create(null)
  let anchor = ''
  for (const row of local.records) {
    if (!picked[row.id]) continue
    if (right[row.id]) anchor = row.id
    else {
      if (!following[anchor]) following[anchor] = []
      following[anchor].push(picked[row.id])
    }
  }
  const append = (id) => {
    if (following[id]) for (const row of following[id]) result.push(row)
  }
  append('')
  for (const row of remote.records) {
    if (picked[row.id]) result.push(picked[row.id])
    append(row.id)
  }
  return result
}

// 首次连接、整本恢复等没有共同基准的情形，缺少一笔不代表删除。
// 每个差异都必须由用户明确选择，不能用三方合并自动推断。
function compare(local, remote, choice) {
  const left = B.indexById(local.records)
  const right = B.indexById(remote.records)
  const rows = []
  const picked = Object.create(null)
  for (const id of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (same(left[id], right[id])) picked[id] = left[id]
    else rows.push(describe(null, left[id], right[id]))
  }
  if (!choice) return { rows }
  verify(choice, rows, !same(settings(local), settings(remote)))
  for (const { id } of rows) picked[id] = choice.rows[id] === 'local' ? left[id] : right[id]
  const book = choice.settings === 'local' ? local : remote
  return { rows, book: { ...book, records: assemble(local, remote, picked, right) } }
}

module.exports = { diff, same, empty, apply, merge, compare, validSide, LIMIT }
