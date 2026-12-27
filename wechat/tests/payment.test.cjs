const test = require('node:test')
const assert = require('node:assert/strict')
const { Member } = require('../miniprogram/lib/member')
const { invoke } = require('../miniprogram/lib/pay-channel')

const orderNo = 'b'.repeat(32)
const plan = { code: 'quarter', priceFen: 800, months: 3, quote: 'db-quote' }
const signed = { timeStamp: '1810000000', package: 'prepay_id=wx_test', signType: 'RSA',
  nonceStr: 'testNonce', paySign: 'A'.repeat(342) + '==' }

function fixture() {
  const storage = new Map()
  const requests = []
  const model = { state: 'PENDING', shows: 0, offline: false, cancel: false, checks: 0, price: 800 }
  const wx = {
    setStorageSync: (k, v) => storage.set(k, structuredClone(v)),
    getStorageSync: (k) => structuredClone(storage.get(k)),
    removeStorageSync: (k) => storage.delete(k),
    requestPayment(o) {
      model.shows++
      if (model.cancel) o.fail({ errMsg: 'requestPayment:fail cancel' })
      else o.success({ errMsg: 'requestPayment:ok' })
    },
  }
  const api = {
    server: 'unit', configured: true, account: () => 'user',
    async postWithCode(owner, route, body) {
      assert.equal(owner, 'user')
      assert.equal(route, '/vip/orders')
      requests.push(body.requestId)
      return { order: { orderNo, amountFen: model.price, months: 3, state: 'PENDING' }, payment: signed }
    },
    async call(owner, method, route) {
      assert.equal(owner, 'user')
      if (route === '/vip') return { active: model.state === 'PAID', expiresAt: Date.now() + 1000000 }
      assert.equal(route, '/vip/orders/' + orderNo + '/confirm')
      assert.equal(method, 'POST')
      model.checks++
      if (model.offline) throw Error('网络中断')
      return { state: model.state, orderNo }
    },
  }
  return { wx, model, storage, requests, open: () => new Member(api, wx) }
}

test('支付返回成功后断网，重启只查原单，服务端核实前不能开通', async () => {
  const f = fixture()
  const before = f.open()
  await before.connect()
  f.model.offline = true
  await assert.rejects(before.pay(plan), /网络中断/)
  assert.equal(before.active(), false)
  const persisted = JSON.stringify([...f.storage.values()])
  assert.doesNotMatch(persisted, /prepay_id|paySign|nonceStr|timeStamp|sessionKey|signature/)
  const after = f.open()
  f.model.offline = false
  await after.resume()
  assert.equal(after.active(), false)
  assert.equal((await after.pay(plan)).state, 'PENDING')
  assert.equal(f.model.shows, 1)
  assert.equal(f.requests.length, 1)
  f.model.state = 'PAID'
  await after.resume()
  assert.equal(after.active(), true)
  assert.equal(after.attempt(), null)
  assert.equal(f.model.checks, 4)
})

test('取消不发权益，重试复用请求号，已支付后正常续费使用新号', async () => {
  const f = fixture()
  const member = f.open()
  await member.connect()
  f.model.cancel = true
  await assert.rejects(member.pay(plan), /已取消支付/)
  assert.equal(f.model.checks, 0)
  assert.equal(member.active(), false)
  f.model.cancel = false
  f.model.state = 'PAID'
  const again = f.open()
  await again.pay(plan)
  assert.equal(f.requests[0], f.requests[1])
  await again.pay(plan)
  assert.notEqual(f.requests[1], f.requests[2])
  assert.equal(again.active(), true)
})

test('订单金额不符、接口字段缺失、签名类型或格式错误时不唤起收银台', async () => {
  const f = fixture()
  const member = f.open()
  await member.connect()
  f.model.price = 799
  await assert.rejects(member.pay(plan), /重新确认/)
  for (const invalid of [undefined, {}, { signType: 'MD5' }, { timeStamp: 1000000000 },
    { package: 'prepay_id=null' }, { package: 'other' }, { nonceStr: '' }, { paySign: 'bad' }]) {
    await assert.rejects(invoke(f.wx, invalid && Object.keys(invalid).length ? { ...signed, ...invalid } : invalid), /失效/)
  }
  assert.equal(f.model.shows, 0)
})

test('断开微信后不在下一账号恢复上一账号的支付请求', async () => {
  const f = fixture()
  const member = f.open()
  await member.connect()
  await member.pay(plan)
  assert.ok(member.attempt())
  member.forget()
  assert.equal(f.storage.size, 0)
  await f.open().resume()
  assert.equal(f.model.checks, 1)
})
