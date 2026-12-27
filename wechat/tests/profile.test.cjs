const test = require('node:test')
const assert = require('node:assert/strict')
const { Profile, avatars, validate, copy } = require('../miniprogram/lib/profile')
const B = require('../miniprogram/lib/book')

function fixture(owner = 'account-1') {
  const store = new Map(), calls = []
  const server = { userNo: '10001', nickname: '橘橘', avatar: 'logo', revision: 0 }
  const app = {
    book: B.empty(), owner, accountOwner() { return this.owner },
    api: { async call(id, method, path, body) {
      calls.push({ id, method, path, body })
      assert.equal(path, '/profile')
      if (method === 'PUT') {
        assert.equal(body.revision, server.revision)
        Object.assign(server, body, {revision: body.revision + 1})
      }
      return { ...server }
    }},
  }
  const storage = { getStorageSync: key => store.get(key), setStorageSync: (key, value) => store.set(key, value) }
  return { app, storage, calls, store, server, p: new Profile(app, storage) }
}

test('用户编号来自真实资料，头像与昵称独立于日常、附加与家庭账本，在其他设备也可读取', async () => {
  const { p, app, calls, server, store } = fixture()
  app.space = { id: 'family', owner: false }
  app.book.name = '家庭共用昵称'
  const old = structuredClone(app.book)
  assert.equal(p.view().number, '')
  assert.notEqual(p.view().nickname, app.book.name)
  const original = await p.load()
  assert.equal(original.number, 'XJ10001')
  const edited = await p.save(app.owner, 0, '   小橘🍊 ', 'pig')
  assert.deepEqual(calls[1], {id: app.owner, method: 'PUT', path: '/profile',
    body: {nickname:'小橘🍊', avatar:'pig', revision:0}})
  assert.equal(edited.number, original.number)
  assert.equal(edited.nickname, '小橘🍊')
  assert.equal(edited.revision, 1)
  assert.deepEqual(app.book, old)
  assert.equal(store.size, 0)
  const otherDevice = new Profile(app, {})
  assert.deepEqual(await otherDevice.load(), edited)
  app.owner = 'account-2'
  server.userNo = '18446744073709551615'
  assert.equal(p.view().number, '')
  assert.equal((await p.load()).number, 'XJ18446744073709551615')
  await assert.rejects(p.save('account-1', 1, '旧昵称', 'diary'), /切换/)
})

test('本机可编辑不登录，示例资料与本机资料、已连接账号完全分开', async () => {
  const {p, app, storage, calls} = fixture('')
  assert.equal(p.view('fish').avatar, 'fish')
  await p.save('', null, '本机', 'logo')
  assert.equal(new Profile(app, storage).view().nickname, '本机')
  app.demo = true
  assert.notEqual(p.view().nickname, '本机')
  await p.save('demo', 0, '演示者', 'agent')
  assert.equal(p.view().nickname, '演示者')
  assert.equal((await p.load()).number, '')
  assert.equal(calls.length, 0)
  app.demo = false
  assert.equal(p.view().avatar, 'logo')
  app.owner = 'cloud'
  assert.equal((await p.load()).nickname, '橘橘')
  app.demo = true
  assert.equal(p.view().number, '')
  p.reset()
  assert.notEqual(p.view().nickname, '演示者')
  app.demo = false
  app.owner = ''
  assert.equal(p.view().nickname, '本机')
})

test('重叠查询共用一次请求，迟到的读取不覆盖新头像，注销前的请求不能写回', async () => {
  const {app, p, server} = fixture()
  let done, count = 0
  const call = app.api.call
  app.api.call = (...args) => {
    if (args[1] === 'PUT') return call(...args)
    count++
    return new Promise(resolve => { done = resolve })
  }
  const older = { ...server }
  const q1 = p.load(), q2 = p.load()
  assert.equal(count, 1)
  await p.save(app.owner, 0, '最新', 'agent')
  done(older)
  for (const v of await Promise.all([q1,q2])) assert.equal(v.avatar,'agent')
  const stale = p.load()
  p.reset()
  done(older)
  await assert.rejects(stale,/切换/)
  assert.equal(p.view().number,'')
  const changing = p.load()
  app.owner = 'other'
  done(older)
  await assert.rejects(changing,/切换/)
  assert.equal(p.view().number,'')
})

test('头像与昵称校验、无效编号拦截、复制内容仅有 XJ 编号，写入失败不提示成功', async () => {
  for (const { id } of avatars) assert.equal(validate(' 小橘 ', id).avatar,id)
  assert.equal(new Set(avatars.map(a=>a.id)).size,8)
  for (const name of ['', '  ', '一二三四五六七八九十十一二', 'x\ny','\u200b']) {
    assert.throws(()=>validate(name, 'diary'),/昵称/)
  }
  assert.throws(()=>validate('小橘','../foo'),/头像/)
  const {p, app, server} = fixture()
  for (const id of ['XJ10001', undefined, '0','a1','123/4','001',{}]) {
    server.userNo = id
    await assert.rejects(p.load(),/读取/)
    assert.equal(p.view().number,'')
  }
  const copied = []
  global.wx = {setClipboardData: opts => copied.push(opts.data)}
  try {
    for (const id of ['','internal-account-id','XJ10001','XJ10abc']) copy(id)
    assert.deepEqual(copied, ['XJ10001'])
  } finally { delete global.wx }
  app.owner = ''
  p.storage.setStorageSync = () => { throw Error('storage') }
  await assert.rejects(p.save('',0,'失败','logo'),/空间不足/)
})

test('断网保留已读资料，重新登录发现微信号变化时清除旧资料且迟到请求不能恢复', async () => {
  const { p, app } = fixture()
  const before = await p.load()
  const realCall = app.api.call
  app.api.call = async () => { throw Error('已断网') }
  await assert.rejects(p.load(), /已断网/)
  assert.deepEqual(p.view(), before)
  const changed = Object.assign(Error('账号已变化'), { code: 'ACCOUNT_MISMATCH' })
  let finish
  app.api.call = async (...args) => {
    if (args[1] === 'PUT') throw changed
    return new Promise(resolve => { finish = () => resolve(realCall(...args)) })
  }
  const earlier = p.load()
  await assert.rejects(p.save(app.owner, before.revision, '不会提交', 'flower'), /账号已变化/)
  assert.equal(p.view().number, '')
  assert.notEqual(p.view().nickname, before.nickname)
  finish()
  await assert.rejects(earlier, /切换/)
  assert.equal(p.view().number, '')
  app.api.call = realCall
  assert.deepEqual(await p.load(), before)
  app.api.call = async () => { throw changed }
  await assert.rejects(p.load(), /账号已变化/)
  assert.equal(p.view().number, '')
})
