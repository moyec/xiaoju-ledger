const B = require('./book')
const Delta = require('./delta')

// 只保留当前这次核对。传到页面的是随机编号、差异摘要和当前分页，不发送整本或账号。
function create(local, remote, owner, rows) {
  return { id: B.id(), owner, local, remote, rows }
}
function matches(review, info, current, owner, local, remote) {
  return !!(review && info && current && review.id === info.reviewId && review.owner === owner &&
    info.tag === current.tag && info.revision === current.revision && info.mutationId === current.mutationId &&
    !!info.incremental === !!current.incremental && review.local === local &&
    (review.remote === remote || Delta.same(review.remote, remote)))
}

function line(book, id, hidden) {
  const r = book.records.find((v) => v.id === id)
  if (!r) return '无此账单'
  const category = book.categories.find((c) => c.id === r.cat)
  const wallet = book.wallets.find((w) => w.id === r.method)
  const amount = hidden ? '••••' : '¥' + B.money(r.value)
  const note = hidden ? '备注已隐藏' : r.note || '无备注'
  return [r.date + ' ' + r.time, (r.kind === 'in' ? '收入' : '支出') + ' ' + amount +
    ' · ' + category.name + ' · ' + wallet.name, note].join('\n')
}
// 用户主动点开单笔，任一端开启金额隐藏时，同时隐藏金额与可能含金额的备注。
function detail(review, id) {
  B.check(review && review.rows.some((row) => row.id === id), '账单已变更，请重新核对')
  const { local, remote } = review
  const hidden = local.hide || remote.hide
  return '本机\n' + line(local, id, hidden) + '\n\n云端\n' + line(remote, id, hidden)
}

module.exports = { create, matches, detail }
