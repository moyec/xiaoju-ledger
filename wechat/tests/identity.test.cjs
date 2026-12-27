const test = require('node:test')
const assert = require('node:assert/strict')
const { Member } = require('../miniprogram/lib/member')
const Identity = require('../miniprogram/lib/identity')

const regular = { vip: false, vipUntil: '', vipPaused: false }
const expiry = new Date(new Date().getFullYear() + 1, 11, 21, 22)
const premium = { active: true, paused: false, expiresAt: expiry.getTime() }
const inactive = { active: false, paused: false, expiresAt: 0 }

function fixture() {
  const requests = [], storage = new Map()
  const member = new Member({
    configured: true, server: 'server',
    async account(owner) { return owner || 'first' },
    call(owner, method, path) {
      return new Promise((resolve, reject) => requests.push({ owner, method, path, resolve, reject }))
    },
  }, {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key,value) => storage.set(key,value),
    removeStorageSync: key => storage.delete(key),
  })
  return { member, requests, storage, app: { member, accountOwner: () => 'first' } }
}

test('只有本人有效会员显示徽章和完整日期，示例账本和家庭账本权限不替代会员身份', () => {
  const { member, app } = fixture()
  app.space = { premium: true }
  member.owner = 'first'
  for (const status of [null, inactive, {...premium, active: 'true'}, {...premium, active: false},
    {...premium, expiresAt: Date.now()}, {...premium, expiresAt: null}, {...premium, expiresAt: Infinity}]) {
    member.status = status
    assert.deepEqual(Identity.view(app), regular)
  }
  member.status = {...premium, paused: true}
  assert.equal(member.active(), false)
  assert.deepEqual(Identity.view(app), {...regular, vipPaused: true})
  member.status = premium
  assert.deepEqual(Identity.view(app), { vip: true, vipUntil: expiry.getFullYear()+'.12.21', vipPaused:false })
  assert.deepEqual(Identity.view({...app, demo:true}), regular)
  assert.deepEqual(Identity.view({...app, accountOwner: () => 'other'}), regular)
  assert.deepEqual(Identity.view({...app, accountOwner: () => ''}), regular)
})

test('已有云同步授权时页面共用一次查询，仅读取会员，不把账号写入会员本地配置', async () => {
  const { member, requests, storage, app } = fixture()
  const read = () => member.refresh({owner:'first', share:true})
  const a = read(), b = read()
  assert.equal(requests.length, 1)
  assert.deepEqual([requests[0].owner, requests[0].method, requests[0].path], ['first','GET','/vip'])
  requests[0].resolve(premium)
  assert.deepEqual(await Promise.all([a,b]), [premium, premium])
  assert.equal(storage.size, 0)
  assert.equal(Identity.view(app).vip, true)
  await member.refresh({owner:'other'})
  assert.equal(requests.length, 1)
})

test('查询乱序、领取试用和断开账号时，旧响应不能覆盖新权益或恢复旧账号', async () => {
  const { member, requests, app } = fixture()
  await member.connect()
  const earlier = member.refresh({share:true})
  const later = member.refresh()
  requests[1].resolve(inactive)
  await later
  requests[0].resolve(premium)
  await earlier
  assert.deepEqual(Identity.view(app), regular)
  const previous = member.refresh()
  const trial = member.trial()
  requests[3].resolve(premium)
  await trial
  requests[2].resolve(inactive)
  await previous
  assert.equal(Identity.view(app).vip, true)
  const late = member.refresh()
  member.forget()
  requests[4].resolve(premium)
  await late
  assert.equal(member.owner, '')
  assert.equal(member.status, null)
  assert.deepEqual(Identity.view(app), regular)
})

test('切换账号立即撤下原会员徽章，旧查询迟到也不会显示到新账号', async () => {
  const { member, requests, app } = fixture()
  await member.connect('first')
  member.status = premium
  const stale = member.refresh()
  await member.connect('second')
  app.accountOwner = () => 'second'
  assert.deepEqual(Identity.view(app), regular)
  requests[0].resolve(premium)
  await stale
  assert.equal(member.owner, 'second')
  assert.deepEqual(Identity.view(app), regular)
})

test('隐藏后不再更新页面，临时离线保留有效状态，微信不匹配时清空徽章', async () => {
  const { member, requests, app } = fixture()
  global.getApp = () => app
  const changes = []
  const page = { setData(data) { changes.push(data) } }
  try {
    app.demo = true
    await Identity.show(page)
    assert.equal(requests.length, 0)
    app.demo = false
    const load = Identity.show(page)
    Identity.hide(page)
    const count = changes.length
    requests[0].resolve(premium)
    await load
    assert.equal(changes.length, count)
    assert.equal(page.expiryTimer, undefined)
    const offline = Identity.show(page)
    requests[1].reject(Error('断网'))
    await offline
    assert.equal(changes.at(-1).vip, true)
    const mismatch = Identity.show(page)
    requests[2].reject(Object.assign(Error('微信变化'), {code:'ACCOUNT_MISMATCH'}))
    await mismatch
    assert.deepEqual(changes.at(-1), regular)
    assert.equal(member.status, null)
  } finally {
    Identity.hide(page)
    delete global.getApp
  }
})
