const test = require('node:test')
const assert = require('node:assert/strict')
const B = require('../miniprogram/lib/book')
const X = require('../miniprogram/lib/extras')
const D = require('../miniprogram/lib/delta')
const F = require('../miniprogram/lib/finance')
const R = require('../miniprogram/lib/routines')
const Summary = require('../miniprogram/lib/summary')
const Report = require('../miniprogram/lib/report')
const Pet = require('../miniprogram/lib/kitten')
const Recovery = require('../miniprogram/lib/recovery')
const Reminder = require('../miniprogram/lib/reminders')
const { Member, catalog, canPay } = require('../miniprogram/lib/member')
const createStorage = require('../miniprogram/lib/storage')
const createApi = require('../miniprogram/lib/api')
const Spaces = require('../miniprogram/lib/spaces')
const LedgerSync = require('../miniprogram/lib/sync')

function store() {
  const m = new Map()
  return {
    getStorageSync: (k) => m.has(k) ? structuredClone(m.get(k)) : '',
    setStorageSync: (k, v) => m.set(k, structuredClone(v)), removeStorageSync: (k) => m.delete(k),
  }
}
function expense(patch = {}) {
  return { id: 'r001', kind: 'out', date: '2024-01-31', time: '19:30',
    value: 7500, cat: 'food', method: 'p0', note: '晚餐', ...patch }
}
function sample() {
  const book = B.empty()
  book.records.push(expense(), expense({ id: 'salary1', value: 30000, cat: 'salary', method: 'p2', kind: 'in' }))
  book.budgets['2024-01'] = { total: 10000, parts: { food: 9000 } }
  return book
}
function template(patch) {
  return { id: 'quick', title: '早餐', cat: 'food', kind: 'out', method: 'p0', value: 800, note: '', ...patch }
}
function rule(patch) {
  return { ...template(), period: 'month', start: '2024-01-31', next: '2024-01-31', auto: true, paused: false, ...patch }
}
function augmented() {
  const b = sample()
  const x = X.edit(b)
  x.templates = [template()]
  x.rules = [rule()]
  F.setAccount(b, 'p0', '钱包', 'cash', 50000)
  F.setAccount(b, 'p2', '银行', 'bank', 3000)
  F.move(b, { type: 'transfer', src: 'p0', dest: 'p2', date: '2024-02-01', value: 40000, note: '存款' })
  F.refund(b, 'r001', 1500, '2024-02-04', '退菜')
  x.goal = 90000
  return b
}

test('快捷记账与连续补记保持模板原值，免费用户最多使用前三个模板', () => {
  const b = B.empty()
  X.edit(b).templates = ['a','b','c','d'].map((id) => template({ id }))
  R.use(b, 'b', '2024-02-02', '08:30', false)
  R.use(b, 'b', '2024-02-01', '08:31', false)
  assert.throws(() => R.use(b, 'd', '2024-02-03', '08:32', false))
  R.use(b, 'd', '2024-02-03', '08:32', true)
  assert.equal(new Set(b.records.map((v) => v.id)).size, 3)
  assert.equal(b.records[2].note, '早餐')
  assert.equal(b.extras.templates[1].note, '')
  assert.deepEqual(R.frequent(b, 'out'), ['food'])
  assert.equal(B.validateBackup(b), b)
})
test('跨闰年与大小月坚持首期日期，跨月补记与重启幂等', () => {
  const book = B.empty()
  X.edit(book).rules.push(rule())
  assert.equal(R.auto(book, '2024-04-30', false), 4)
  assert.deepEqual(book.records.map((r) => r.date), ['2024-04-30','2024-03-31','2024-02-29','2024-01-31'])
  assert.equal(book.records[2].id, 'cy_quick_20240229')
  assert.equal(R.auto(book, '2024-04-30', false), 0)
  book.records.splice(1, 1)
  assert.equal(R.auto(book, '2024-04-30', false), 0)
  const annual = rule({ start: '2024-02-29', next: '2027-02-28', period: 'year' })
  assert.equal(X.nextDate(annual), '2028-02-29')
  assert.equal(X.nextDate(rule({ start: '2024-12-31', next: '2024-12-31', period: 'week' })), '2025-01-07')
  B.validateBackup(book)
})
test('手动确认只入账一次，可跳过，暂停后恢复从下一期开始', () => {
  const b = B.empty(), r = rule({ auto: false })
  X.edit(b).rules = [r]
  R.decide(b, r.id, r.next, '2024-02-01', false, false)
  assert.equal(b.records.length, 1)
  assert.throws(() => R.decide(b, r.id, '2024-01-31', '2024-03-01', false, false))
  R.decide(b, r.id, r.next, '2024-03-01', false, true)
  assert.equal(b.records.length, 1)
  r.paused = true
  assert.equal(R.due(b, '2025-11-30', true).length, 0)
  R.resume(r, '2025-12-04')
  assert.equal(r.next, '2025-12-31')
  X.edit(b).rules.push(rule({ id: 'extra' }))
  assert.equal(R.auto(b, '2024-01-31', false), 0)
  assert.equal(R.auto(b, '2024-01-31', true), 1)
})
test('两个离线设备的自动账单与服务器使用同一编号，合并不会生成双份', () => {
  const base = B.empty()
  X.edit(base).rules = [rule()]
  const a = structuredClone(base), b = structuredClone(base)
  R.auto(a, '2024-02-29', true)
  R.auto(b, '2024-02-29', true)
  X.edit(a).templates.push(template({ id: 'a' }))
  X.edit(b).templates.push(template({ id: 'b' }))
  const result = D.merge(base, a, b)
  assert.equal(result.conflicts.count, 0)
  assert.equal(result.conflicts.settings.length, 0)
  assert.equal(result.book.records.length, 2)
  assert.equal(result.book.extras.templates.length, 2)
  B.validateBackup(result.book)
})
test('退款按原消费月冲减预算，按发生日返回原支付账户，部分和全额均不计收入', () => {
  const b = sample()
  F.refund(b, 'r001', 1500, '2024-02-02', '少了一份')
  const jan = B.aggregate(B.inMonth(b, '2024-01'))
  assert.deepEqual([jan.out, jan.in, jan.net], [6000, 30000, 24000])
  assert.equal(B.aggregate(B.inMonth(b, '2024-02')).in, 0)
  assert.equal(F.balance(b, '2024-01-31').rows[0].balance, -7500)
  assert.equal(F.balance(b, '2024-02-02').rows[0].balance, -6000)
  assert.equal(Summary.budgetView(b, '2024-01', jan, '2024-01-31').daily, '40.00')
  assert.throws(() => F.refund(b, 'r001', 6001, '2024-02-03', ''))
  assert.throws(() => F.refund(b, 'salary1', 10, '2024-02-03', ''))
  assert.throws(() => F.refund(b, 'r001', 10, '2024-01-30', ''))
  F.refund(b, 'r001', 6000, '2024-02-03', '')
  assert.equal(B.aggregate(B.inMonth(b, '2024-01')).out, 0)
  assert.equal(b.records[0].value, 7500)
  assert.match(B.csv(b, '2024-01'), /原支出 75.00，退款 75.00/)
  assert.equal(F.entries(b, 'p0').length, 3)
})
test('原支出删除、撤销、升级备份和冲突恢复均保留关联退款', () => {
  const book = augmented()
  const api = store(), storage = createStorage(api)
  storage.save(book)
  const app = { book, storage, update(fn, options) {
    const next = structuredClone(this.book)
    fn(next)
    storage.save(next, undefined, options)
    this.book = next
    return true
  } }
  Recovery.remove(app, book.records[0])
  assert.equal(app.book.extras.refunds.length, 0)
  assert.equal(storage.recent()[0].refunds.length, 1)
  Recovery.restore(app, 'r001')
  assert.deepEqual(storage.load(), book)
  assert.deepEqual(B.validateBackup(JSON.parse(JSON.stringify(book))), book)
})
test('账户转账和还款不增减净资产，余额调整不计收支，超过欠款不允许还款', () => {
  const book = augmented(), before = F.balance(book)
  F.setAccount(book, '', '信用卡', 'credit', -5500)
  const dest = book.wallets.at(-1).id
  const repay = { type: 'repay', dest, src: 'p2', date: '2024-02-03', value: 3500, note: '' }
  F.move(book, repay)
  assert.equal(F.balance(book).debt, 2000)
  assert.equal(F.balance(book).net, before.net - 5500)
  assert.throws(() => F.move(book, repay))
  F.move(book, { type: 'adjust', dest: 'p2', src: '', date: '2024-02-06', value: -125, note: '' })
  assert.equal(F.balance(book).net, before.net - 5625)
  assert.equal(B.aggregate(B.inMonth(book, '2024-02')).out, 0)
  assert.equal(F.entries(book, '').length, 3)
  B.validateBackup(book)
})
test('扩展数据拒绝多余字段、跨对象错误引用、非法金额和日期', () => {
  const edits = [
    (x) => { x.admin = true },
    (x) => { x.goal = -1 },
    (x) => { x.templates[0].title = '' },
    (x) => { x.rules[0].next = '2024-03-30' },
    (x) => { x.assets.push(x.assets[0]) },
    (x) => { x.refunds[0].record = 'salary1' },
    (x) => { x.refunds[0].value = 7501 },
    (x) => { x.movements[0].src = 'p2' },
    (x) => { x.movements[0].value = '800' },
    (x) => { x.movements[0].type = 'unknown' },
    (x) => { x.refunds[0].date = '2024-02-30' },
  ]
  for (const edit of edits) {
    const b = augmented()
    edit(b.extras)
    assert.throws(() => B.validateBackup(b), String(edit))
  }
})
test('月报、年报和组合筛选排除内部变动，未设预算或无收入不计算错误比例', () => {
  const book = augmented()
  const monthly = Report.summarize(book, '2024-01')
  assert.equal(monthly.usage, '60%')
  assert.equal(monthly.saving, '80%')
  assert.equal(monthly.out, '60.00')
  assert.equal(Report.offset('2024-01', -1), '2023-12')
  const annual = Report.summarize(book, '2024-01', true, 'food', 'p0')
  assert.equal(annual.trend.length, 12)
  assert.equal(annual.trend[0].amount, '60.00')
  assert.equal(annual.income, '0.00')
  assert.equal(annual.usage, '—')
  assert.equal(annual.saving, '—')
  assert.equal(annual.categories[0].name, '餐饮')
  book.hide = true
  const hidden = Report.summarize(book, '2024-01')
  assert.equal(hidden.out, '••••')
  assert.equal(hidden.usage, '—')
  assert.equal(hidden.lastOut, '••••')
})
test('预算按剩余日含当天向下取整，历史月份无日限额，超支可花金额为零', () => {
  const b = sample()
  b.budgets['2024-02'] = { total: 10000, parts: {} }
  assert.equal(Summary.budgetView(b, '2024-02', B.aggregate([]), '2024-02-01').daily, '3.44')
  assert.equal(Summary.budgetView(b, '2024-02', { out: 12000 }, '2024-02-29').daily, '0.00')
  assert.equal(Summary.budgetView(b, '2024-02', { out: 0 }, '2024-03-01').daily, '')
})

test('套餐价格仅取自服务端，动态增删、推荐、下架、网络失败都无本地回退价', async () => {
  const requests = []
  let error = false
  const plans = [{ code: 'p', title: '自定义套餐', months: 5, priceFen: 1234, quote: 'server-id', recommended: true }]
  const api = createApi({ request: (o) => {
    requests.push(o)
    if (error) o.fail({})
    else o.success({ statusCode: 200, data: { paymentAvailable: true, plans, trialDays: 7 } })
  } }, 'http://127.0.0.1:10000/api/v1')
  let data = await catalog(api)
  assert.deepEqual(data.plans.map((v) => v.price), ['¥12.34'])
  assert.equal(data.plans[0].average, '¥2.47')
  assert.equal(requests[0].header.Authorization, undefined)
  assert.ok(requests[0].url.endsWith('/vip/plans'))
  plans[0].priceFen = 2500
  assert.equal((await catalog(api)).plans[0].price, '¥25')
  plans[0].priceFen = 0
  await assert.rejects(catalog(api))
  plans.pop()
  data = await catalog(api)
  assert.equal(data.paymentAvailable, false)
  assert.equal(data.plans.length, 0)
  error = true
  await assert.rejects(catalog(api))
  assert.equal(requests.length, 5)
})
test('确认支付只提交套餐、报价、幂等号和换码，客户端成功后仍等待服务端权益', async () => {
  const io = store()
  let wxPaid = 0, active = false, quote = 'new'
  const orderNo = 'a'.repeat(32)
  io.requestPayment = (opts) => {
    assert.deepEqual(Object.keys(opts).sort(), ['fail', 'nonceStr', 'package', 'paySign', 'signType', 'success', 'timeStamp'])
    assert.equal(opts.package, 'prepay_id=example')
    wxPaid++
    opts.success({})
  }
  const api = {
    configured: true, account: () => 'owner',
    postWithCode(id, path, data) { return this.call(id, 'POST', path, { ...data, code: 'single-use' }) },
    call(id, verb, path, data) {
      assert.equal(id, 'owner')
      if (path === '/vip/orders') {
        assert.deepEqual(Object.keys(data).sort(), ['code','planCode','quote','requestId'])
        if (data.quote !== quote) throw Object.assign(Error('已调价'), { code: 'PRICE_CHANGED' })
        return { order: { orderNo, state: 'PENDING', amountFen: 1598, months: 3 },
          payment: { timeStamp: '1820000000', nonceStr: 'once', package: 'prepay_id=example',
            signType: 'RSA', paySign: 'A'.repeat(342) + '==', other: false } }
      }
      if (path.endsWith('confirm')) return { orderNo, state: active ? 'PAID' : 'PENDING' }
      return { active, expiresAt: Date.now() + 500000 }
    },
  }
  const member = new Member(api, io)
  await member.connect()
  const plan = { code: 'any', quote, priceFen: 1598, months: 3 }
  assert.equal((await member.pay(plan)).state, 'PENDING')
  assert.equal(member.active(), false)
  active = true
  await member.confirm(orderNo)
  assert.equal(member.active(), true)
  member.status.expiresAt = Date.now() - 100
  assert.equal(member.active(), false)
  quote = 'revised'
  await assert.rejects(member.pay(plan), { code: 'PRICE_CHANGED' })
  assert.equal(wxPaid, 1)
  member.forget()
  assert.equal(new Member(api, io).owner, '')
})
test('一次性微信提醒以用户明确同意为准，拒绝后不请求服务端', async () => {
  let calls = 0
  const member = { postWithCode: (path, payload) => { calls++; return payload } }
  await assert.rejects(Reminder.subscribe({ requestSubscribeMessage: (o) => o.success({ tmpl: 'reject' }) },
    member, 'tmpl', '20:30'))
  assert.equal(calls, 0)
  const result = await Reminder.subscribe({ requestSubscribeMessage: (o) => o.success({ tmpl: 'accept' }) },
    member, 'tmpl', '20:30')
  assert.equal(calls, 1)
  assert.equal(result.time, '20:30')
  const b = sample(), pref = { enabled: true, time: '20:00' }
  assert.equal(Reminder.visible(pref, b, '2024-01-31', '20:00'), false)
  assert.equal(Reminder.visible(pref, b, '2024-02-01', '19:59'), false)
  assert.equal(Reminder.visible(pref, b, '2024-02-01', '20:00'), true)
  assert.equal(Reminder.visible({ ...pref, dismissed: '2024-02-01' }, b, '2024-02-01', '20:00'), false)
})
test('成就按自然日去重，保留 30 天奖励，会员过期回落到免费主题', () => {
  const io = store(), book = B.empty()
  let paid = false
  const app = { book, today: () => '2024-03-01', hasVip: () => paid }
  for (let i = 0; i < 30; i++) {
    book.records.push(expense({ id: 'd' + i, date: X.day('2024-03-01', -i) }))
  }
  book.records.push(expense({ id: 'same', date: '2024-03-01' }))
  const earned = Pet.view(app, io)
  assert.equal(earned.days, 30)
  assert.equal(earned.best, 30)
  assert.equal(earned.streak, 30)
  assert.equal(earned.art, 'fish')
  Pet.set(app, io, { outfit: 'flower', theme: 'mint' })
  book.records = []
  assert.equal(Pet.view(app, io).art, 'flower')
  assert.equal(Pet.view(app, io).theme, 'orange')
  paid = true
  assert.equal(Pet.view(app, io).theme, 'mint')
  Pet.set(app, io, { outfit: 'crown' })
  paid = false
  assert.equal(Pet.view(app, io).outfit, 'auto')
})
test('储蓄目标、预算将尽、未记账和当天首笔对应不同首页状态', () => {
  const b = sample()
  assert.equal(Pet.progress(b, '2024-02-01').mood, 'sleep')
  b.budgets['2024-01'].total = 9000
  assert.equal(Pet.progress(b, '2024-01-31').mood, 'pig')
  X.edit(b).goal = 20000
  assert.equal(Pet.progress(b, '2024-01-31').mood, 'crown')
  b.records = [expense()]
  b.budgets = {}
  assert.equal(Pet.progress(b, '2024-01-31').mood, 'logo')
})
test('切换附加账本时默认本地数据、缓存、恢复点独立，跨用户或无权限不可直接进入', async () => {
  const io = store(), base = 'local', owner = 'owner01'
  const id = '00000000-0000-0000-0000-0000000000ab'
  const mainStorage = createStorage(io, base)
  mainStorage.save(sample())
  const remote = augmented()
  let denied = false
  const scoped = { account: async () => owner, read: async () => {
    if (denied) throw Error('已移除')
    return { book: remote, revision: 1, mutationId: 'initial_book' }
  } }
  const app = {
    storage: mainStorage, mainStorage, book: sample(), api: { scoped: (v) => {
      assert.equal(v, id)
      return scoped
    } }, member: { owner }, today: () => '2024-02-02', canReplaceBook: () => true, notifySync: () => {},
  }
  app.sync = new LedgerSync(app, app.api)
  const space = { id, title: '测试账本', kind: 'family', writable: true, premiumUntil: Date.now() + 360000 }
  await Spaces.switchTo(app, space, io, base)
  assert.deepEqual(app.book, remote)
  assert.equal(Spaces.current(app), '测试账本')
  assert.equal(Spaces.writable(app), true)
  app.space.premiumUntil = 1
  assert.equal(Spaces.writable(app), false)
  app.storage.keepRemote(sample())
  assert.ok(app.storage.previous())
  Spaces.main(app)
  assert.deepEqual(app.book, sample())
  assert.equal(app.storage.previous(), null)
  assert.equal(app.storage.metadata().cloud, null)
  denied = true
  await assert.rejects(Spaces.switchTo(app, space, io, base))
  assert.deepEqual(app.book, sample())
})

test('中途断开微信后，延迟返回的登录、权益和订单结果都不能重新登录', async () => {
  const calls = []
  const io = { ...store(), login: (opts) => opts.success({ code: 'fresh' }),
    request: (opts) => {
      if (opts.method === 'DELETE') opts.success({ statusCode: 204 })
      else calls.push(opts)
    } }
  const api = createApi(io, 'http://127.0.0.1:10001')
  const member = new Member(api, io)
  const sent = () => new Promise((resolve) => setImmediate(resolve))
  const done = (data) => calls.shift().success({ statusCode: 200, data })
  let connecting = member.connect()
  await sent()
  await api.logout()
  done({ accountId: 'old', token: 'old-token' })
  await assert.rejects(connecting, /已关闭/)
  assert.equal(member.owner, '')
  connecting = member.connect()
  await sent()
  done({ accountId: 'new', token: 'new-token' })
  await connecting
  assert.equal(member.owner, 'new')
  assert.equal(new Member(createApi(io, 'http://127.0.0.1:10002'), io).owner, '')
  const response = member.trial()
  await sent()
  member.forget()
  await api.logout()
  done({ active: true, expiresAt: Date.now() + 10000 })
  await assert.rejects(response, /已关闭/)
  assert.equal(member.active(), false)
  assert.equal(new Member(api, io).owner, '')
})

test('微信支付要求服务端渠道、终端能力和 iOS 开关均符合要求', () => {
  const device = (platform) => ({
    requestPayment() {}, getDeviceInfo: () => ({ platform }), canIUse: (s) => s === 'requestPayment',
  })
  const info = { paymentMethod: 'WECHAT_PAY', iosAvailable: true }
  assert.equal(canPay({}, info), false)
  assert.equal(canPay(device('ios'), info), true)
  assert.equal(canPay(device('ios'), { ...info, iosAvailable: false }), false)
  assert.equal(canPay(device('android'), info), true)
  assert.equal(canPay(device('android'), {}), false)
  assert.equal(canPay({ ...device('android'), canIUse: () => false }, info), false)
})
test('模拟会话过期，重新登录后下单使用新 code 并且保留同一个请求号', async () => {
  let next = 0
  const calls = []
  const io = { ...store(), login: (o) => o.success({ code: String(++next) }),
    request: (o) => {
      calls.push([o.url.split('/').pop(), o.data.code, o.data.requestId, o.header.Authorization])
      if (o.url.endsWith('/wechat')) return o.success({ statusCode: 200, data: { accountId: 'a', token: 't' + next } })
      if (calls.length === 2) return o.success({ statusCode: 401, data: {} })
      o.success({ statusCode: 200, data: { ok: true } })
    } }
  const member = new Member(createApi(io, 'http://127.0.0.1:10001'), io)
  await member.connect()
  assert.equal((await member.postWithCode('/vip/orders', { requestId: 'repeat' })).ok, true)
  assert.deepEqual(calls, [['wechat','1',undefined,undefined], ['orders','2','repeat','Bearer t1'],
    ['wechat','3',undefined,undefined], ['orders','4','repeat','Bearer t3']])
})

const familyId = '00000000-0000-0000-0000-000000000014'
const userId = '00000000-0000-0000-0000-000000000015'
const mySpace = { id: familyId, owner: true, kind: 'family', generation: 2, title: '家用' }

test('不能删除日常账本、他人账本、不同版本和未成功同步的账本', async () => {
  let calls = 0
  const app = {
    member: { owner: userId, call() { calls++ } }, space: mySpace,
    sync: { view: () => ({ enabled: true }), pause() {} },
  }
  for (const target of [
    { ...mySpace, kind: 'main', id: userId }, { ...mySpace, owner: false }, { ...mySpace, kind: 'history' },
  ]) {
    app.space = target
    await assert.rejects(Spaces.recycle(app, target), /只能删除/)
  }
  app.space = mySpace
  await assert.rejects(Spaces.recycle(app, { ...mySpace, generation: 1 }), /只能删除/)
  for (const state of [{ dirty: true }, { enabled: false }, { conflict: {} }, { problem: '暂停' }, { busy: true }]) {
    app.sync = { busy: state.busy, view: () => ({ enabled: true, ...state }), pause() {} }
    await assert.rejects(Spaces.recycle(app, mySpace), /处理未同步/)
  }
  assert.equal(calls, 0)
})

test('删除请求未确认时禁止重复提交，断网不切换，云端确认后回到日常账本', async () => {
  const closed = [], calls = []
  let finish
  const app = {
    space: { ...mySpace, writable: true, premiumUntil: Date.now() + 10000 },
    closeRevokedSpace(...args) { closed.push(args) },
    member: { owner: userId, call: (...args) => {
      calls.push(args)
      return new Promise((resolve, reject) => { finish = { resolve, reject } })
    } },
    sync: { view: () => ({ enabled: true }), pause() {} },
  }
  const first = Spaces.recycle(app, mySpace)
  assert.equal(Spaces.writable(app), false)
  await assert.rejects(Spaces.recycle(app, mySpace))
  assert.deepEqual(calls, [['DELETE', '/books/' + familyId + '?generation=2']])
  finish.reject(Error('断网'))
  await assert.rejects(first, /断网/)
  assert.equal(Spaces.writable(app), true)
  assert.deepEqual(closed, [])
  const second = Spaces.recycle(app, mySpace)
  finish.resolve()
  await second
  assert.deepEqual(closed, [[familyId, '账本已移入回收站', true]])
  assert.equal(app.deletingSpace, '')
})

test('网络错误和旧账本的权限回包都不关闭当前账本，确实撤权时才退出', async () => {
  const closed = []
  let fail
  const app = {
    space: mySpace, sync: {}, closeRevokedSpace: (id) => closed.push(id),
    member: { owner: userId, call: (method, path) => {
      assert.equal(method, 'GET')
      assert.equal(path, '/books/' + familyId + '/access?generation=' + app.space.generation)
      return new Promise((_, reject) => { fail = reject })
    } },
  }
  const deny = () => fail({ status: 403, code: 'BOOK_ACCESS' })
  let task = Spaces.checkAccess(app)
  fail(Error('离线'))
  await task
  task = Spaces.checkAccess(app)
  app.sync = {}
  deny()
  await task
  task = Spaces.checkAccess(app)
  app.space = { ...mySpace, generation: 3 }
  deny()
  await task
  assert.deepEqual(closed, [])
  task = Spaces.checkAccess(app)
  deny()
  await task
  assert.deepEqual(closed, [familyId])
})

test('恢复后仅打开新版云端数据，不回放删除前的离线修改，也不清理日常账本', async () => {
  const io = store(), mainStorage = createStorage(io, 'local'), versions = [], restored = augmented()
  mainStorage.save(sample(), { accountId: userId, revision: 3, dirty: false })
  const app = {
    storage: mainStorage, mainStorage, book: sample(), today: () => '2024-04-18',
    member: { owner: userId }, canReplaceBook: () => true, notifySync() {},
    api: { scoped: (id, version) => {
      assert.equal(id, familyId)
      versions.push(version)
      return { read: async () => ({ book: version ? structuredClone(restored) : sample(), revision: 2 }) }
    } },
  }
  app.sync = new LedgerSync(app, app.api)
  await Spaces.switchTo(app, { ...mySpace, generation: 0 }, io, 'local')
  const old = app.storage
  const local = sample()
  local.records[0].note = '离线编辑'
  old.save(local)
  assert.equal(old.discardSyncedSpace(), false)
  Spaces.main(app)
  assert.equal(mainStorage.discardSyncedSpace(), false)
  await Spaces.switchTo(app, { ...mySpace, generation: 1 }, io, 'local')
  assert.deepEqual(versions, [0, 1])
  assert.deepEqual(app.book, restored)
  assert.equal(app.storage.metadata().cloud.dirty, false)
  assert.equal(app.storage.discardSyncedSpace(), true)
  assert.equal(app.storage.metadata().tag, '')
  assert.deepEqual(old.load(), local)
  assert.deepEqual(mainStorage.load(), sample())
})

test('恢复次数贯穿账本管理、全量和增量读写，默认账本不附加参数', async () => {
  const routes = []
  const api = createApi({
    login: (o) => o.success({ code: 'c' }),
    request(o) {
      if (o.url.endsWith('/auth/wechat')) return o.success({ statusCode: 200, data: { token: 't', accountId: userId } })
      routes.push(o.method + ' ' + o.url.slice('local'.length))
      o.success({ statusCode: 200, data: {} })
    },
  }, 'local')
  const scoped = api.scoped(familyId, 2)
  await api.read(userId)
  await scoped.read(userId)
  await scoped.write(userId, {})
  await scoped.changes(userId, 5)
  await scoped.push(userId, {})
  const scope = 'book=' + familyId + '&generation=2'
  assert.deepEqual(routes, [
    'GET /ledger', 'GET /ledger?' + scope, 'PUT /ledger?' + scope,
    'GET /ledger/changes?since=5&' + scope, 'PUT /ledger/changes?' + scope,
  ])
  assert.equal(Spaces.route(mySpace, '/restore'), '/books/' + familyId + '/restore?generation=2')
  assert.throws(() => Spaces.route({ ...mySpace, generation: -1 }), /账本状态/)
})
