const B = require('./book')
const X = require('./extras')
const labels = { day: '每天', week: '每周', month: '每月', year: '每年' }

function limit(key, paid) {
  return paid ? Infinity : key === 'rules' ? 1 : 3
}
function due(book, today, paid) {
  return X.get(book).rules.filter((r, index) =>
    index < limit('rules', paid) && !r.paused && r.next <= today)
}
function plain(t) {
  return { kind: t.kind, cat: t.cat, method: t.method, value: t.value, note: t.note || t.title || '' }
}
function use(book, id, today, time, paid) {
  const all = X.get(book).templates
  const index = all.findIndex((t) => t.id === id)
  B.check(index >= 0 && index < limit('templates', paid), '此模板暂不可用')
  const entry = { ...plain(all[index]), id: B.id(), date: today, time }
  B.upsert(book, entry)
  return entry
}
// 每个“规则和日期”共用一个编号。推进日期与新增流水必须在同一次 app.update 中完成。
function post(book, r, ids, skip = false) {
  const id = 'cy_' + r.id + '_' + r.next.replace(/-/g, '')
  if (!skip && !ids.has(id)) {
    book.records.unshift({ ...plain(r), id, date: r.next, time: '00:00' })
    ids.add(id)
  }
  r.next = X.nextDate(r)
}
function decide(book, id, date, today, paid, skip) {
  const rule = due(book, today, paid).find((r) => r.id === id && !r.auto && r.next === date)
  B.check(rule, '本期已处理或规则已变化')
  post(book, rule, new Set(book.records.map((r) => r.id)), skip)
}
function auto(book, today, paid) {
  const ids = new Set(book.records.map((r) => r.id))
  let count = 0
  for (const r of due(book, today, paid)) {
    if (!r.auto) continue
    while (r.next <= today && count < 100) {
      post(book, r, ids)
      count++
    }
  }
  return count
}
// 暂停期间的项目不补记。恢复时从今天或下一期开始。
function resume(r, today) {
  r.paused = false
  if (r.next >= today) return
  if (r.period === 'day') r.next = today
  if (r.period === 'week') {
    const weeks = Math.ceil((Date.parse(today) - Date.parse(r.next)) / 604800000)
    r.next = X.day(r.next, weeks * 7)
  }
  while (r.next < today) r.next = X.nextDate(r)
}
function frequent(book, kind) {
  const result = [], enabled = new Set(book.categories.filter((c) => c.kind === kind && c.enabled).map((c) => c.id))
  for (const row of book.records) {
    if (row.kind === kind && enabled.delete(row.cat)) result.push(row.cat)
    if (result.length >= 3) break
  }
  return result
}

module.exports = { labels, limit, due, use, post, decide, auto, resume, frequent, plain }
