const B = require('./book')
function example() {
  const b = B.empty(),
    m = '2026-12'
  function add(day, time, cat, note, value) {
    b.records.push({
      id: B.id(),
      date: m + '-' + B.pad(day),
      time,
      kind: cat === 'salary' ? 'in' : 'out',
      cat,
      note,
      method: 'p0',
      value,
    })
  }
  add(16, '12:30', 'food', '午餐', 3200)
  add(16, '09:10', 'transit', '地铁', 400)
  add(16, '08:45', 'coffee', '拿铁', 1800)
  add(15, '20:16', 'shopping', '超市购物', 12850)
  add(15, '09:00', 'salary', '工资', 860000)
  for (let i = 1; i <= 14; i++) {
    add(i, '12:10', 'food', '午餐', 3000 + i * 100)
    add(i, '19:05', 'food', '晚餐', i === 14 ? 6600 : 5300)
  }
  ;[1800, 2400, 2600, 2800, 2200, 2800].forEach((n, i) => add(i * 2 + 1, '08:40', 'coffee', '咖啡', n))
  ;[4800, 6000, 8600, 8000, 5000].forEach((n, i) => add(i * 3 + 1, '17:40', 'transit', '出行', n))
  ;[12500, 26800, 29850].forEach((n, i) => add(i * 5 + 3, '19:40', 'shopping', '生活用品', n))
  add(6, '15:00', 'home', '物业费', 65600)
  b.budgets[m] = {
    total: 500000,
    parts: { food: 200000, shopping: 120000, home: 80000, transit: 50000, coffee: 50000 },
  }
  return B.validate(b)
}
module.exports = example
