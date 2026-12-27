// 两个独立设备运行编译后的小程序，用户编号和资料都由回环端口上的 Java 服务提供。
const assert = require('node:assert/strict')
module.exports = async function profileLive(phone, traffic) {
  const user = 'browser-profile-owner'
  async function open() {
    const device = await phone(user)
    await device.tab('user')
    await device.tap('.avatar')
    await device.hit('connect')
    await device.ok()
    await device.p.waitForSelector('.copy-no')
    await device.ready()
    return device
  }
  const first = await open()
  await first.p.locator('.nickname-input').fill('小橘和阿喵')
  await first.tap('.avatar-choice[data-id=flower]')
  const number = await first.p.evaluate(()=>current().data.number)
  assert.match(number,/^XJ\d+$/)
  await first.hit('save')
  await first.p.waitForSelector('.profile-no')
  const second = await open()
  assert.deepEqual(await second.p.evaluate(()=>[current().data.number,current().data.nickname,current().data.avatar]),
    [number, '小橘和阿喵', 'flower'])
  await first.tap('.avatar')
  await first.ready()
  await first.p.locator('.nickname-input').fill('此设备草稿')
  await second.p.locator('.nickname-input').fill('第二台手机')
  await second.tap('.avatar-choice[data-id=fish]')
  await second.hit('save')
  await second.p.waitForSelector('.profile-no')
  await first.hit('save')
  await first.hit('resolve')
  await first.ok()
  assert.deepEqual(await first.p.evaluate(()=>[current().data.nickname,current().data.avatar]),['第二台手机','fish'])
  await first.back()
  const initial = traffic.filter(r => r.user === user)
  assert.ok(initial.some(r => r.url === '/vip' && r.method === 'GET'))
  // 个人资料连接后首页会读取反馈未读数，允许只读查询，但不得写入反馈或主动同步账本。
  const expected = new Set(['POST /auth/wechat', 'GET /profile', 'PUT /profile', 'GET /vip', 'GET /feedback?recent=true'])
  assert.ok(initial.every(r => expected.has(r.method + ' ' + r.url)))
  assert.ok(!initial.some(r => r.url.startsWith('/ledger')))
  assert.equal(await first.p.locator('.vip-badge').count(), 0)
  assert.equal(await first.p.locator('.member-entry').innerText(), '了解权益')
  console.log('两个设备查看相同编号，昵称头像同步、并发冲突和不主动上传账本通过')

  async function sync(device) {
    await device.p.evaluate(()=>getApp().sync.run({enable:true}))
    await device.ready()
    assert.equal(await device.p.evaluate(()=>getApp().sync.problem),'')
  }
  await first.menu('pay')
  await first.hit('account')
  await first.p.locator('input[data-field=name]').fill('抖音零钱')
  await first.tap('.pay-option[data-icon=bank]')
  assert.equal(await first.p.evaluate(()=>current().data.walletIcons.find(w=>w.id===current().data.icon).name),'抖音')
  await first.p.locator('input[data-field=amount]').fill('80')
  await first.hit('saveAccount')
  const id = await first.p.evaluate(()=>{
    const app=getApp(), method=app.book.wallets.at(-1).id
    if (!app.update(b=>b.records.push({id:'tea',value:2200,cat:'coffee',method,kind:'out',
        note:'柠檬茶',date:app.today(),time:'09:00'}))) throw Error('构造账单失败')
    return method
  })
  await first.back()
  await sync(first)
  await sync(second)
  assert.deepEqual(await second.p.evaluate(()=>{
    const b=getApp().book, method=b.records[0].method, wallet=b.wallets.find(w=>w.id===method)
    return [method,wallet.name,wallet.icon,load('lib/wallet-icons').choices.find(v=>v.id===wallet.icon).name]
  }),[id,'抖音零钱','bank','抖音'])
  console.log('抖音图标在资产账户中保存成功，另一端拉取后名称、图标与账单关联一致')
  await first.menu('pay')
  await first.tap('.wallet-item[data-id="'+id+'"]')
  await first.hit('remove')
  await first.tap('[data-hit=chooseTarget][data-id=p0]')
  await first.hit('confirmDelete')
  await first.ok()
  await first.back()
  await sync(first)
  await sync(second)
  const result=await second.p.evaluate((id)=>{
    const b=getApp().book
    return [b.wallets.some(w=>w.id===id),b.extras.assets.some(a=>a.id===id),
      b.records[0].method,load('lib/finance').balance(b).net,current().data.number]
  },id)
  assert.deepEqual(result,[false,false,'p0',5800,number])
  assert.ok(traffic.some(r=>r.user===user&&r.method==='PUT'&&r.url==='/ledger/changes'))
  console.log('从资产账户页迁移并删除，另一端增量拉取后账单、净资产和编号一致')
}
