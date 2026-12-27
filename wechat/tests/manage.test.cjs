const test = require('node:test')
const assert = require('node:assert/strict')
const B = require('../miniprogram/lib/book')
const X = require('../miniprogram/lib/extras')
const F = require('../miniprogram/lib/finance')
const Manage = require('../miniprogram/lib/manage')
const W = require('../miniprogram/lib/wallet-icons')

test('第九枚支付图标为抖音，旧图标编码可用，银行卡和银行账户类型仍使用黄色卡片', () => {
  assert.deepEqual(W.choices[8], {id:'bank', name:'抖音'})
  assert.equal(W.choices.some(item => item.name === '银行'), false)
  assert.equal(W.icon({ name:'抖音' }), 'bank')
  assert.equal(W.icon({ name:'抖音零钱' }), 'bank')
  assert.equal(W.icon({ icon:'bank', name:'旧自建项' }), 'bank')
  assert.equal(W.icon({ id:'p2', name:'工资卡' }), 'debit')
  assert.equal(W.icon({ name:'银行' }), 'debit')
  assert.equal(W.icon({ type:'bank', name:'工资卡' }), 'debit')
  assert.equal(W.icon({ icon:'purse', name:'抖音' }), 'purse')
  const b = B.empty()
  Manage.save(b,{payment:true,name:'抖音',icon:'bank'})
  const before = structuredClone(b.wallets)
  assert.equal(W.displayList(b).at(-1).icon,'bank')
  assert.deepEqual(b.wallets,before)
  B.validateBackup(b)
})

function fixture() {
  const book = B.empty()
  Manage.save(book, { kind: 'out', name: '下午茶', icon: 'coffee' })
  Manage.save(book, { payment: true, name: '茶饮卡', icon: 'voucher' })
  return { book, cat: book.categories.at(-1).id, method: book.wallets.at(-1).id }
}
function record(cat, method) {
  return { id: 'purchase', cat, method, kind: 'out', date: '2026-12-10', time: '15:30', value: 2200, note: '热茶' }
}

test('支付及收支内置项改名、换图标、停用和排序后仍受保护，自建项排到最前可删除', () => {
  const { book, cat, method } = fixture()
  book.categories.reverse()
  book.wallets.reverse()
  Manage.save(book, { kind: 'in', editing: 'salary', name: '月薪', icon: 'wallet' })
  Manage.save(book, { kind: 'out', editing: 'food', name: '一日三餐', icon: 'coffee' })
  assert.equal(book.categories.find((c) => c.id === 'salary').icon, 'wallet')
  assert.throws(() => Manage.remove(book, false, 'food'), /内置/)
  for (const w of book.wallets.slice(1)) {
    Manage.save(book, { payment: true, editing: w.id, name: '账户' + w.id, icon: 'purse' })
    w.enabled = false
    assert.throws(() => Manage.remove(book, true, w.id), /内置/)
  }
  assert.throws(() => Manage.remove(book, true, method), /先启用/)
  book.wallets[1].enabled = true
  Manage.remove(book, true, method)
  Manage.remove(book, false, cat)
  assert.ok(!book.wallets.some((w) => w.id === method))
  assert.ok(!book.categories.some((c) => c.id === cat))
  B.validateBackup(book)
})

test('同类型名称去空格后查重，停用项也检查，空白、过长、不合法图标和过期选择均不写入', () => {
  const { book, cat, method } = fixture()
  book.wallets.at(-1).enabled = false
  Manage.save(book, { kind: 'in', name: ' 下午茶 ', icon: 'wallet' })
  assert.equal(book.categories.at(-1).name, '下午茶')
  const before = structuredClone(book)
  assert.throws(() => Manage.save(book, { kind: 'out', name: ' 下午茶 ', icon: 'coffee' }), /已存在/)
  assert.throws(() => Manage.save(book, { payment: true, name: '茶饮卡', icon: 'coin' }), /已存在/)
  for (const name of [' ', '一二三四五六七八九']) {
    assert.throws(() => Manage.save(book, { kind: 'out', name, icon: 'food' }), /名称/)
  }
  assert.throws(() => Manage.save(book, { payment: true, editing: method, name: 'a', icon: '../a' }), /图标/)
  assert.throws(() => Manage.save(book, { kind: 'in', editing: cat, name: 'b', icon: 'book' }), /找不到/)
  assert.deepEqual(book, before)
})

test('12 个支付图标支持备份，旧数据按名称、编号和明确配置的类型展示，展示不改动数据', () => {
  const { book, cat, method } = fixture()
  assert.equal(new Set(W.choices.map((w) => w.id)).size, 12)
  for (const { id } of W.choices) {
    Manage.save(book, { payment: true, editing: method, name: '自选', icon: id })
    assert.equal(W.icon(B.validateBackup(structuredClone(book)).wallets.at(-1)), id)
  }
  book.wallets.at(-1).icon = 'invalid'
  assert.throws(() => B.validateBackup(book), /图标/)
  for (const w of book.wallets) delete w.icon
  book.wallets[1].name = '现金'
  book.wallets[2].name = '工资卡'
  X.edit(book).assets.push({ id: method, initial: 0, type: 'credit' })
  book.records.push(record(cat, method))
  const before = structuredClone(book)
  assert.deepEqual(W.displayList(book).map((v) => v.icon), ['wxpay', 'cash', 'debit', 'cash', 'credit'])
  assert.equal(B.describe(book, book.records)[0].rows[0].paymentIcon, 'credit')
  assert.equal(F.balance(book).rows[2].type, 'bank')
  assert.deepEqual(B.validateBackup(book), before)
})

test('迁移分类和支付方式后保留退款、模板、周期日期与月预算，禁止替换成停用项、其他收支类型或自己', () => {
  const { book, cat, method } = fixture()
  const r = record(cat, method)
  book.records.push(r)
  book.budgets = {
    '2026-12': { total: 10000, parts: { [cat]: 2500, food: 5000 } },
    '2027-01': { total: 15000, parts: { [cat]: 10000 } },
  }
  const x = X.edit(book)
  const t = { id: 'tea', title: ' tea ', value: r.value, cat, method, kind: r.kind, note: r.note }
  x.templates.push(t)
  x.rules.push({ ...t, id: 'teaDay', auto: true, paused: false, start: r.date, next: '2027-01-10', period: 'month' })
  F.refund(book, r.id, 700, '2027-01-01', '退差价')
  const refund = structuredClone(x.refunds)
  book.categories.find((c) => c.id === 'coffee').enabled = false
  const before = structuredClone(B.validate(book))
  assert.deepEqual(Manage.removal(book, false, cat).uses, ['1 笔账单', '2 个月的分类预算', '1 个快捷模板', '1 条周期规则'])
  for (const id of ['', cat, 'salary', 'coffee']) assert.throws(() => Manage.remove(book, false, cat, id), /替代分类/)
  assert.throws(() => Manage.remove(book, true, method), /接收账户/)
  assert.deepEqual(book, before)
  Manage.remove(book, false, cat, 'food')
  Manage.remove(book, true, method, 'p0')
  for (const row of [book.records[0], x.templates[0], x.rules[0]]) {
    assert.equal(row.cat, 'food')
    assert.equal(row.method, 'p0')
  }
  assert.deepEqual(book.records[0], { ...before.records[0], cat: 'food', method: 'p0' })
  assert.equal(x.rules[0].next, '2027-01-10')
  assert.deepEqual(x.refunds, refund)
  assert.equal(B.inMonth(book, '2026-12')[0].value, 1500)
  assert.deepEqual(book.budgets['2026-12'], { total: 10000, parts: { food: 7500 } })
  assert.deepEqual(book.budgets['2027-01'], { total: 15000, parts: { food: 10000 } })
  B.validateBackup(book)
})

test('账户合并保留期初金额、调整、转账和各日净资产，禁止产生自转账或超出金额上限', () => {
  const { book, cat, method } = fixture()
  F.setAccount(book, method, '茶饮卡', 'other', 15000, 'voucher')
  F.setAccount(book, 'p1', '支付宝', 'other', -500)
  F.setAccount(book, 'p2', '银行卡', 'bank', 9999999999)
  book.records.push(record(cat, method))
  F.refund(book, 'purchase', 100, '2026-12-11', '')
  F.move(book, { type: 'transfer', src: 'p0', dest: method, value: 500, date: '2026-12-12', note: '转入' })
  F.move(book, { type: 'adjust', src: '', dest: method, value: -300, date: '2026-12-13', note: '调整' })
  const dates = [9, 10, 11, 12, 13].map((n) => '2026-12-' + B.pad(n))
  const net = () => dates.map((d) => F.balance(book, d).net)
  const original = net()
  assert.deepEqual(Manage.removal(book, true, method).targets.map((w) => w.id), ['p1', 'p3'])
  for (const id of ['p0', 'p2']) assert.throws(() => Manage.remove(book, true, method, id), /接收账户/)
  Manage.remove(book, true, method, 'p1')
  assert.equal(book.extras.assets.find((w) => w.id === 'p1').initial, 14500)
  assert.ok(!book.extras.assets.some((a) => a.id === method))
  assert.ok(book.extras.movements.every((m) => m.dest === 'p1'))
  assert.deepEqual(net(), original)
  B.validateBackup(book)
})

test('已收还款只能迁移到另一个信用账户，找不到可用账户时不删除', () => {
  const { book, method } = fixture()
  F.setAccount(book, method, '月付', 'credit', -3000, 'credit')
  F.move(book, { type: 'repay', src: 'p0', dest: method, value: 500, date: '2026-12-12', note: '还款' })
  assert.equal(Manage.removal(book, true, method).targets.length, 0)
  assert.throws(() => Manage.remove(book, true, method, 'p3'), /接收账户/)
  F.setAccount(book, 'p2', '另一张卡', 'credit', -7500)
  assert.deepEqual(Manage.removal(book, true, method).targets.map((v) => v.id), ['p2'])
  Manage.remove(book, true, method, 'p2')
  assert.equal(F.balance(book).rows.find((v) => v.id === 'p2').balance, -10000)
  B.validateBackup(book)
})
