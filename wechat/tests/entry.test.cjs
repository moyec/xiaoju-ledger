const test = require('node:test')
const assert = require('node:assert/strict')
const B = require('../miniprogram/lib/book')
const Calc = require('../miniprogram/lib/calculator')
const Entry = require('../miniprogram/lib/entry')
const Prefs = require('../miniprogram/lib/entry-settings')
const type = (keys) => [...keys].reduce(B.press, '')

test('实时四则运算遵循优先级与左结合，只在结尾按分舍入', () => {
  for (const [expression, value] of [
    ['2+3×4-5÷2', 1150], ['.1+.2', 30], ['1÷3×3', 100], ['1÷3+1÷3+1÷3', 100],
    ['20/2*3-5', 2500], ['8-6-1', 100], ['1-5+9', 500], ['0.01÷2', 1],
    ['1.15×0.1', 12], ['13.39÷0.1', 13390], ['99999999.99÷3×3', 9999999999],
    ['8÷4÷2', 100], ['1.2×2.5', 300], ['0×10+1', 100], ['0.01×0.5+0.01×0.5', 1],
  ]) assert.equal(B.sum(type(expression)), value, expression)
  assert.equal(Entry.preview('1-3'), '= ¥-2.00')
  assert.equal(Entry.preview('3÷0'), '除数不能为零')
  assert.equal(Entry.preview('1+'), '继续输入金额')
  assert.equal(Entry.preview('0.17'), '')
  assert.equal(B.sum('12*2/4'), 600)
  assert.equal(Calc.calculate('5-5'), 0)
  assert.equal(type('00001..2.3+-×÷05'), '1.23÷5')
  assert.equal(type('×÷.3+÷.5'), '0.3÷0.5')
  assert.equal(B.press('3.55×4', 'del'), '3.55×')
  assert.equal(B.press('7.5', 'clear'), '')
  assert.equal(type('1+'.repeat(40)).length, 44)
  assert.throws(() => B.sum('99999999×99999999'), /算式太复杂/)
  for (const s of ['0.01÷3','0÷0','4-6','2+','4÷','12-12','-1','1++1','1.'.repeat(4),'1e99',
    '1/0','3-+4','00.123','123456789','NaN','0.2×.1','0.05*','constructor','2'.repeat(45),null,1])
    assert.throws(() => B.sum(s))
})

// 仅在 Node 测试中使用 BigInt 作为独立的精确参照，客户端无需 BigInt。
test('四则运算与 1200 组精确分数的结果一致', () => {
  let seed = 155
  const random = (limit) => {
    seed = (seed * 48271) % 2147483647
    return seed % limit
  }
  for (let i = 0; i < 1200; i++) {
    const [a, b, c, d, e] = Array.from({length: 5}, () => BigInt(random(10000) + 1))
    const yuan = (v) => (Number(v) / 100).toFixed(2)
    const text = yuan(a) + '÷' + yuan(b) + (i % 2 ? '-' : '+') + yuan(c) + '×' + yuan(d) + '÷' + yuan(e)
    const n = a * 100n * e + (i % 2 ? -1n : 1n) * c * d * b, den = b * e
    const sign = n < 0n ? -1n : 1n
    const rounded = Number(sign * ((2n * sign * n + den) / (2n * den)))
    assert.equal(Calc.calculate(text) || 0, rounded, text)
  }
})

test('补记按月末、闰年和明确日期取值，当前月、未来月和无效月份使用今天', () => {
  const today = '2026-03-31'
  assert.equal(Entry.entryDate('2026-02', today), '2026-02-28')
  assert.equal(Entry.entryDate('2024-02', today), '2024-02-29')
  assert.equal(Entry.entryDate('2025-11', today), '2025-11-30')
  assert.equal(Entry.entryDate('2026-02', today, '2026-02-07'), '2026-02-07')
  for (const month of ['2026-03', '2026-04', '2026-13', '', undefined]) assert.equal(Entry.entryDate(month, today), today)
})

test('两分钟内跨午夜也能识别疑似重复，收支、分类、金额和账单本身严格区分', () => {
  const row = { id: 'one', kind: 'out', cat: 'food', value: 100, date: '2026-01-01', time: '00:01' }
  const prev = { ...row, id: 'prev', date: '2025-12-31', time: '23:59' }
  assert.equal(Entry.duplicate([prev], row), prev)
  for (const edited of [row, {...prev, kind:'in'}, {...prev, value:101}, {...prev, cat:'coffee'}, {...prev, time:'23:58'}])
    assert.equal(Entry.duplicate([edited], row), undefined)
})

function fixture(t) {
  const disk = new Map()
  global.wx = {
    getStorageSync(k) { return structuredClone(disk.get(k)) },
    setStorageSync(k, v) { disk.set(k, structuredClone(v)) },
    removeStorageSync(k) { disk.delete(k) },
  }
  t.after(() => { delete global.wx })
  const app = { book: B.empty(), base: 'local', owner: 'a', accountOwner() { return this.owner },
    today() { return '2026-03-31' }, time() { return '19:20' } }
  return { app, disk }
}

test('本机默认支付方式的三种策略、停用回退、置顶和排序均不修改账本', (t) => {
  const { app } = fixture(t), wallets = app.book.wallets
  const selected = () => Prefs.walletChoice(wallets, Prefs.settings(app)).id
  assert.equal(selected(), 'p0')
  Prefs.remember(app, 'p2')
  assert.equal(selected(), 'p2')
  Prefs.setWallet(app, 3)
  assert.equal(selected(), 'p1')
  Prefs.remember(app, 'p3')
  assert.equal(selected(), 'p1')
  wallets[1].enabled = false
  assert.equal(selected(), 'p0')
  assert.equal(Prefs.walletOptions(wallets, Prefs.settings(app)).selected, 1)
  Prefs.setWallet(app, 0)
  assert.equal(selected(), 'p3')
  Prefs.setWallet(app, 1)
  assert.equal(selected(), 'p0')
  Prefs.setWallet(app, 3)
  assert.equal(selected(), 'p2')
  wallets.splice(2, 1)
  assert.equal(selected(), 'p0')
  const original = structuredClone(app.book)
  Prefs.togglePin(app, 'coffee')
  Prefs.togglePin(app, 'transit')
  assert.deepEqual(Prefs.order(app.book.categories, Prefs.settings(app).pins).slice(0,2).map((c)=>c.id), ['transit','coffee'])
  assert.equal(Prefs.togglePin(app, 'transit'), false)
  assert.deepEqual(Prefs.settings(app).pins, ['coffee'])
  assert.equal(Prefs.setWallet(app, 120), false)
  assert.deepEqual(app.book, original)
})

test('账号、服务环境、账本、恢复代次和示例间隔离，失去访问权清理当前空间的草稿与偏好', (t) => {
  const { app, disk } = fixture(t)
  const form = { kind: 'out', date: '2026-12-16', time: '12:32', note: '咖啡', amount: '1.23×', cat: 'coffee', method: 'p2' }
  const set = () => {
    assert.ok(Entry.saveDraft(app, 'new', form))
    assert.ok(Prefs.togglePin(app, 'coffee'))
    assert.ok(Prefs.setWallet(app, 4))
  }
  const empty = () => {
    assert.equal(Entry.draft(app, 'new'), undefined)
    assert.deepEqual(Prefs.settings(app).pins, [])
    assert.equal(Prefs.settings(app).mode, 'last')
  }
  set()
  app.owner = 'b'; empty()
  app.owner = ''; empty()
  app.owner = 'a'; app.base = 'other'; empty()
  app.base = 'local'; app.space = { id: 'book-a' }; empty(); set()
  app.space.id = 'book-b'; empty()
  app.space = { id: 'book-a', generation: 1 }; empty()
  app.space.generation = 0
  assert.equal(Entry.draft(app, 'new').form.note, '咖啡')
  Prefs.clearSpace(app); empty()
  app.space = null
  assert.equal(Entry.draft(app, 'new').form.amount, '1.23×')
  const count = disk.size
  app.demo = true; empty(); set()
  assert.equal(disk.size, count)
  app.demo = false
  assert.ok(Entry.saveDraft(app, 'new', null))
  assert.equal(Entry.draft(app, 'new'), undefined)
  assert.equal(Entry.saveDraft(app, 'new', { ...form, amount: 'garbage' }), false)
  assert.equal(Entry.saveDraft(app, 'new', { ...form, date: '2026-02-30' }), false)
})
