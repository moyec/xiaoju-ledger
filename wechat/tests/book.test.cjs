const test = require('node:test')
const assert = require('node:assert/strict')
const B = require('../miniprogram/lib/book')
const example = require('../miniprogram/lib/example')
const S = require('../miniprogram/lib/summary')
const storage = require('../miniprogram/lib/storage')
const month = '2026-12'
const stats = (b) => B.aggregate(B.inMonth(b, month))
test('示例的日流水、收支、分类和预算相符', () => {
  const b = example(),
    a = stats(b)
  assert.equal(b.records.length, 48)
  assert.equal(a.out, 328000)
  assert.equal(a.in, 860000)
  assert.equal(a.net, 532000)
  assert.equal(a.days, 16)
  assert.equal(a.byDate.out['2026-12-16'], 5400)
  const s = S.statistics(b, month, 'out', a, '2026-12-16')
  assert.deepEqual(
    s.list.map((x) => x.percent),
    [40, 25, 20, 10, 5],
  )
  assert.equal(s.dots.length, 16)
  const limits = S.budgetView(b, month, a)
  assert.equal(limits.amount, '1,720.00')
  assert.equal(limits.percent, 65.6)
  assert.deepEqual(limits.hints, ['居住预算已用 82%'])
})
test('全部金额以分计算，防止浮点累加和无效输入', () => {
  const type = (v) => [...v].reduce(B.press, '')
  assert.equal(B.sum(type('0.10+0.2')), 30)
  assert.equal(B.sum(type('.06+2+29.94')), 3200)
  assert.equal(type('00007..208'), '7.20')
  assert.equal(type('123456789.99'), '12345678.99')
  assert.equal(B.press('10+', 'del'), '10')
  assert.throws(() => B.sum('99999999+10'))
  for (const s of ['', '.', '0', '+.01', '1.235', 'NaN', '1e10', '-5', '1++2'])
    assert.throws(() => B.sum(s))
  assert.equal(B.money(-103468), '-1,034.68')
})
test('跨月修改只替换原记录，收入不消耗预算，删除后重算', () => {
  const b = example(),
    lunch = b.records[0]
  B.upsert(b, { ...lunch, value: 2800 })
  assert.equal(stats(b).out, 327600)
  assert.equal(S.budgetView(b, month, stats(b)).amount, '1,724.00')
  B.upsert(b, { ...lunch, date: '2026-11-30' })
  assert.equal(b.records.length, 48)
  assert.equal(B.aggregate(B.inMonth(b, '2026-11')).out, 3200)
  assert.equal(stats(b).out, 324800)
  B.upsert(b, { ...lunch, kind: 'in', cat: 'salary' })
  assert.equal(stats(b).in, 863200)
  assert.equal(S.budgetView(b, month, stats(b)).amount, '1,752.00')
  b.records = b.records.filter((x) => x.id !== lunch.id)
  assert.equal(stats(b).net, 535200)
})
test('80% 预警与超支，分类分配不得超过月预算', () => {
  const b = example()
  b.budgets[month] = { total: 410000, parts: {} }
  assert.deepEqual(S.budgetView(b, month, stats(b)).hints, ['本月预算已用 80%'])
  b.budgets[month].total = 328000
  assert.deepEqual(S.budgetView(b, month, stats(b)).hints, ['本月预算已用完'])
  b.budgets[month].total = 300000
  const p = S.budgetView(b, month, stats(b))
  assert.equal(p.exceeded, true)
  assert.equal(p.fill, 100)
  assert.equal(p.amount, '280.00')
  b.budgets[month].parts = { food: 300001 }
  assert.throws(() => B.validate(b))
})
test('金额隐藏覆盖列表、圆环、坐标刻度和预算页', () => {
  const b = example()
  b.hide = true
  const a = stats(b),
    s = S.statistics(b, month, 'out', a, '2026-12-16')
  assert.equal(s.total, '••••')
  assert.ok(s.list.every((i) => i.value === '••••'))
  assert.ok(s.marks.every((i) => i.value === ''))
  assert.equal(B.describe(b, b.records)[0].rows[0].value, '••••')
  assert.equal(S.budgetView(b, month, a).rows[0].limit, '••••')
})
test('闰年、年界和无账单月份', () => {
  assert.ok(B.validDate('2024-02-29'))
  assert.ok(!B.validDate('2025-02-29'))
  assert.ok(!B.validDate('2024-04-31'))
  assert.equal(B.dayName('2025-12-31', '2026-01-01'), '昨天')
  const b = B.empty(),
    a = stats(b)
  assert.equal(S.statistics(b, month, 'out', a, '2026-12-01').dots[0].y, 164)
  assert.equal(S.budgetView(b, month, a).active, false)
})
test('损坏备份和无效引用被拒绝，已停用的选项仍能显示', () => {
  for (const corrupt of [
    (b) => (b.version = 3),
    (b) => b.records.push(b.records[0]),
    (b) => (b.records[0].value = -1),
    (b) => (b.records[0].time = '24:00'),
    (b) => (b.records[1].date = '2025-02-29'),
    (b) => (b.records[0].cat = 'salary'),
    (b) => (b.records[1].method = 'unknown'),
    (b) => (b.categories[0].id = 'constructor'),
    (b) => b.wallets.forEach((w) => (w.enabled = false)),
    (b) => (b.categories[0].icon = '../bad'),
    (b) => (b.budgets[month].parts.salary = 1),
  ]) {
    const b = example()
    corrupt(b)
    assert.throws(() => B.validate(b))
  }
  const b = example()
  b.categories[0].enabled = false
  B.validate(b)
  assert.equal(B.describe(b, b.records)[0].rows[0].category, '餐饮')
})
test('CSV 保留引号和换行，公式样式备注转为普通文本', () => {
  const b = example()
  b.records[0].note = ' =1+2,"饭"\n午饭'
  const s = B.csv(b, month)
  assert.equal(s.charCodeAt(0), 0xfeff)
  assert.ok(s.includes('"\' =1+2,""饭""\n午饭"'))
  assert.ok(s.includes('2026-12-16,12:30,支出,"餐饮",32.00'))
})
test('大账本分块存储，写入分块或切换索引失败时仍可读回旧账本', () => {
  const values = new Map()
  let fail = Infinity
  const api = {
    getStorageSync: (k) => values.get(k),
    setStorageSync(k, v) {
      if (--fail === 0) throw Error('disk full')
      values.set(k, v)
    },
    removeStorageSync: (k) => values.delete(k),
  }
  const s = storage(api),
    b = example()
  assert.deepEqual(s.load(), B.empty())
  s.save(b)
  const large = example()
  large.records = Array.from({ length: 1950 }, (_, i) => ({
    ...b.records[0],
    id: 'r' + i,
    note: '🍊'.repeat(40),
  }))
  for (const n of [1, 2, 3, 4]) {
    fail = n
    assert.throws(() => s.save(large))
    assert.deepEqual(s.load(), b)
  }
  fail = Infinity
  s.save(large)
  assert.deepEqual(storage(api).load(), large)
  const head = values.get('orange.ledger.1')
  values.delete('orange.ledger.1.' + head.tag + '.0')
  assert.throws(() => s.load())
})
test('原生项目页面齐全，包内媒体与小程序总大小符合预期', () => {
  const fs = require('node:fs'),
    path = require('node:path')
  const dir = path.resolve(__dirname, '../miniprogram')
  for (const route of require('../miniprogram/app.json').pages)
    for (const ext of ['js', 'json', 'wxml', 'wxss'])
      assert.ok(fs.statSync(path.join(dir, route + '.' + ext)).size > 0)
  const size = (p) =>
    fs.statSync(p).isDirectory()
      ? fs.readdirSync(p).reduce((s, f) => s + size(path.join(p, f)), 0)
      : fs.statSync(p).size
  assert.ok(size(dir) < 2 * 1024 * 1024)
  // 媒体需递归统计，同一文件被多个页面引用时只计一次。
  const media = require('../tools/media-budget.cjs')
  const report = media.inventory(dir)
  assert.ok(report.list.length > 0)
  assert.ok(report.total <= 200000, report.total)
  assert.doesNotThrow(() => media.verify(report))
})
