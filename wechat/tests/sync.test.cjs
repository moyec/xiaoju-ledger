const test = require('node:test')
const assert = require('node:assert/strict')
const B = require('../miniprogram/lib/book')
const example = require('../miniprogram/lib/example')
const createStorage = require('../miniprogram/lib/storage')
const LedgerSync = require('../miniprogram/lib/sync')
const createApi = require('../miniprogram/lib/api')
const endpoint = require('../miniprogram/lib/config')

function fixture(initial) {
  const values = new Map()
  const storage = createStorage({
    getStorageSync: (k) => values.get(k),
    setStorageSync: (k, v) => values.set(k, structuredClone(v)),
    removeStorageSync: (k) => values.delete(k),
  })
  if (initial) storage.save(initial)
  let remote = { revision: 0, book: null, mutationId: null }
  let calls = 0
  const api = {
    configured: true,
    account: async () => {
      calls++
      return 'alice'
    },
    read: async () => structuredClone(remote),
    write: async (account, change) => {
      assert.equal(account, 'alice')
      if (change.expectedRevision !== remote.revision) {
        throw Object.assign(Error('冲突'), { status: 409 })
      }
      remote = {
        revision: remote.revision + 1,
        book: structuredClone(change.book),
        mutationId: change.mutationId,
      }
      return { revision: remote.revision, mutationId: remote.mutationId }
    },
    logout: async () => {},
  }
  const app = {
    storage,
    book: storage.load(),
    canReplaceBook: () => true,
    notifySync: () => {},
    change(name) {
      this.book = { ...this.book, name }
      storage.save(this.book)
    },
    restart() {
      this.book = storage.load()
      this.sync = new LedgerSync(this, api)
    },
  }
  app.restart()
  return {
    app,
    api,
    values,
    receive(book) {
      remote = { revision: remote.revision + 1, book, mutationId: B.id() }
    },
    calls: () => calls,
    snapshot: () => remote,
  }
}

test('默认离线。示例和损坏的账本不登录、不读写云端', async () => {
  const { app, calls } = fixture(example())
  await app.sync.run()
  app.demo = true
  await app.sync.run({ enable: true })
  app.demo = false
  app.blocked = true
  await app.sync.run({ enable: true })
  assert.equal(calls(), 0)
})

test('旧索引迁移、断开同步，云端及本机均保留原始账本', async () => {
  const local = example()
  const { app, calls, snapshot } = fixture(local)
  await app.sync.run({ enable: true })
  assert.deepEqual(snapshot().book, local)
  assert.equal(app.sync.view().dirty, false)
  await app.sync.disconnect()
  app.change('离线修改')
  await app.sync.run()
  assert.equal(calls(), 1)
  assert.equal(app.sync.view().enabled, false)
  assert.equal(snapshot().book.name, local.name)
  assert.equal(app.storage.load().name, '离线修改')
})

test('首次连接时两个账本都有数据，未确认时保留两份。确认期间版本变化要重新核对', async () => {
  const { app, receive, snapshot } = fixture(example())
  receive({ ...B.empty(), name: '云端一' })
  await app.sync.run({ enable: true })
  const original = app.sync.conflict
  assert.ok(original)
  assert.equal(app.book.records.length, 48)
  assert.equal(snapshot().book.name, '云端一')
  receive({ ...B.empty(), name: '云端二' })
  await app.sync.run({ choice: 'local', confirmed: original })
  assert.notEqual(app.sync.conflict.revision, original.revision)
  assert.equal(snapshot().book.name, '云端二')
  await app.sync.run({ choice: 'remote', confirmed: app.sync.conflict })
  assert.equal(app.storage.load().name, '云端二')
  assert.equal(app.sync.conflict, null)
})

test('换机拉取云端，编辑表单打开期间暂缓替换，冲突时可手动保留本机', async () => {
  const { app, receive, snapshot } = fixture()
  receive(example())
  await app.sync.run({ enable: true })
  assert.equal(app.book.records.length, 48)
  app.canReplaceBook = () => false
  receive(B.empty())
  await app.sync.run()
  assert.equal(app.sync.deferred, true)
  assert.equal(app.book.records.length, 48)
  app.change('正在编辑')
  app.canReplaceBook = () => true
  await app.sync.run()
  assert.ok(app.sync.conflict)
  await app.sync.run({ choice: 'local', confirmed: app.sync.conflict })
  assert.equal(snapshot().book.name, '正在编辑')
  assert.equal(snapshot().revision, 3)
})

test('提交成功后网络断开，重启仍能识别原提交并同步后续编辑', async () => {
  const { app, api, snapshot } = fixture(example())
  const save = api.write
  api.write = async (...args) => {
    await save(...args)
    throw Error('已断网')
  }
  await app.sync.run({ enable: true })
  assert.match(app.sync.view().problem, /断网/)
  assert.equal(app.sync.view().dirty, true)
  app.change('离线修改')
  app.restart()
  api.write = save
  await app.sync.run()
  assert.equal(snapshot().revision, 2)
  assert.equal(snapshot().book.name, '离线修改')
  assert.equal(app.sync.view().dirty, false)
})

test('上传中继续修改本机，首次回执不能把新编辑标为已上传', async () => {
  const { app, api, snapshot } = fixture(B.empty())
  const save = api.write
  api.write = async (...args) => {
    api.write = save
    app.change('稍后的版本')
    return save(...args)
  }
  await app.sync.run({ enable: true })
  assert.equal(snapshot().revision, 2)
  assert.equal(snapshot().book.name, '稍后的版本')
  assert.equal(app.sync.view().dirty, false)
})

test('读取后再发生写冲突会自动刷新冲突信息，不覆盖其他设备', async () => {
  const { app, api, receive, snapshot } = fixture(example())
  api.write = async () => {
    receive({ ...B.empty(), name: '其他设备' })
    throw Object.assign(Error('冲突'), { status: 409 })
  }
  await app.sync.run({ enable: true })
  assert.ok(app.sync.conflict)
  assert.equal(snapshot().book.name, '其他设备')
  assert.equal(app.book.records.length, 48)
})

test('切入示例后旧回调不写个人数据，损坏的云端响应不落盘', async () => {
  const { app, api, snapshot } = fixture(B.empty())
  api.read = async () => {
    app.sync.pause()
    app.demo = true
    app.book = example()
    return snapshot()
  }
  await app.sync.run({ enable: true })
  assert.equal(snapshot().book, null)
  app.demo = false
  app.restart()
  api.read = async () => ({ revision: 1, mutationId: B.id(), book: { version: 3 } })
  await app.sync.run({ enable: true })
  assert.ok(app.sync.view().problem)
  assert.deepEqual(app.storage.load(), B.empty())
})

test('401 只重试一次，重新登录后账号变化时阻止提交', async () => {
  let logins = 0
  let writes = 0
  const api = createApi(
    {
      login: ({ success }) => success({ code: 'test' }),
      request: ({ url, success }) => {
        if (url.endsWith('/wechat')) {
          logins++
          success({
            statusCode: 200,
            data: { accountId: logins === 1 ? 'a' : 'b', token: 'token' },
          })
        } else {
          writes++
          success({ statusCode: 401, data: {} })
        }
      },
    },
    'http://127.0.0.1:8080/api/v1',
  )
  await assert.rejects(api.write('a', { book: B.empty() }), { code: 'ACCOUNT_MISMATCH', message: /账号已变化/ })
  assert.equal(logins, 2)
  assert.equal(writes, 1)
})

const online = 'https://ledger.example.invalid/api/v1'
// 仅在本测试进程中配置模拟地址，不读写实际账户。
require('../miniprogram/lib/site').apiBase = online
function wechat(envVersion) {
  return {
    login: ({ success }) => success({ code: 'fake-code' }),
    request() {},
    getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
  }
}

test('开发、体验、正式版都使用线上 HTTPS，非微信环境不发请求', () => {
  for (const env of ['develop', 'trial', 'release']) assert.equal(endpoint(wechat(env)), online)
  assert.equal(endpoint(wechat('unknown')), '')
  assert.equal(endpoint({}), '')
  assert.equal(endpoint({ ...wechat('develop'), getAccountInfoSync() { throw Error('offline') } }), '')
})

test('扫码预览请求使用完整路径，凭证只随已登录请求发送', async () => {
  const wx = wechat('develop')
  const calls = []
  wx.request = ({ url, method, success, header }) => {
    calls.push([method, url, header.Authorization])
    success({ statusCode: 200, data: { accountId: 'mobile', token: 'fake-token' } })
  }
  const api = createApi(wx)
  const id = await api.account()
  await api.read(id)
  await api.write(id, {})
  await api.logout()
  assert.deepEqual(calls, [
    ['POST', online + '/auth/wechat', undefined],
    ['GET', online + '/ledger', 'Bearer fake-token'],
    ['PUT', online + '/ledger', 'Bearer fake-token'],
    ['DELETE', online + '/auth/session', 'Bearer fake-token'],
  ])
})

test('从旧调试服切换到线上保留账本，重新确认前不登录或上传', async () => {
  const { app, api, values, calls, snapshot } = fixture(example())
  const head = values.get('orange.ledger.1')
  head.cloud = { accountId: 'old', revision: 8, dirty: true, pending: 'previous' }
  const storageApi = {
    getStorageSync: (key) => values.get(key),
    setStorageSync: (key, value) => values.set(key, structuredClone(value)),
    removeStorageSync: (key) => values.delete(key),
  }
  app.storage = createStorage(storageApi, online)
  app.restart()
  await app.sync.run()
  assert.equal(calls(), 0)
  assert.equal(app.sync.view().enabled, false)
  assert.equal(app.storage.load().records.length, 48)
  await app.sync.run({ enable: true })
  assert.equal(snapshot().revision, 1)
  assert.equal(app.storage.metadata().cloud.accountId, 'alice')
  assert.equal(createStorage(storageApi, online).metadata().cloud.revision, 1)
  assert.equal(createStorage(storageApi, 'https://other.invalid').metadata().cloud, null)
  app.change('上线后新增')
  app.sync = new LedgerSync(app, api)
  await app.sync.run()
  assert.equal(snapshot().revision, 2)
})

test('真机域名拦截和 502 提示区分原因，不回显原始响应', async () => {
  const wx = wechat('develop')
  wx.request = ({ fail }) => fail({ errMsg: 'request:fail url not in domain list' })
  await assert.rejects(createApi(wx).account(), /request 合法域名/)
  wx.request = ({ success }) => success({ statusCode: 502, data: '<html>bad gateway</html>' })
  await assert.rejects(createApi(wx).account(), /502/)
})

test('同笔不同内容、两边独有记录和设置分开计数，确认保留云端后可找回本机', async () => {
  const local = example()
  const remote = structuredClone(local)
  remote.records[0].note = '另一台设备上的备注'
  remote.records[1].id = B.id()
  remote.name = '新昵称'
  const { app, receive } = fixture(local)
  receive(remote)
  await app.sync.run({ enable: true })
  assert.deepEqual(app.sync.conflict.diff, { localOnly: 1, remoteOnly: 1, changed: 1, settings: '昵称' })
  assert.ok(!JSON.stringify(app.sync.view()).includes('另一台设备上的备注'))
  await app.sync.run({ choice: 'remote', confirmed: app.sync.conflict })
  assert.deepEqual(app.storage.load(), remote)
  const saved = app.storage.previous()
  assert.equal(saved.source, 'local')
  assert.deepEqual(app.storage.readPrevious(saved.tag), local)
  assert.equal(app.sync.view().dirty, false)
})

test('保留本机前先保存对方版本，写入失败时拒绝覆盖云端并可重试', async () => {
  const local = example()
  const { app, receive, snapshot } = fixture(local)
  const remote = { ...local, records: local.records.slice(2) }
  receive(remote)
  await app.sync.run({ enable: true })
  const keep = app.storage.keepRemote
  app.storage.keepRemote = () => { throw Error('本机存储空间不足') }
  await app.sync.run({ choice: 'local', confirmed: app.sync.conflict })
  assert.deepEqual(snapshot().book, remote)
  assert.match(app.sync.view().problem, /空间/)
  assert.ok(app.sync.conflict)
  app.storage.keepRemote = keep
  await app.sync.run({ choice: 'local', confirmed: app.sync.conflict })
  const saved = app.storage.previous()
  assert.equal(saved.source, 'cloud')
  assert.deepEqual(app.storage.readPrevious(saved.tag), remote)
  assert.deepEqual(snapshot().book, local)
  assert.equal(app.sync.conflict, null)
})

test('确认期间本地再次编辑，旧确认不可覆盖新记录，冲突前不上传整本', async () => {
  const local = example()
  const { app, api, receive, snapshot } = fixture(local)
  receive({ ...local, records: [] })
  let writes = 0
  api.write = async () => { writes++; throw Error('不应写入') }
  await app.sync.run({ enable: true })
  const old = app.sync.conflict
  app.change('最新本机')
  app.sync.changed()
  await app.sync.run({ choice: 'remote', confirmed: old })
  assert.equal(app.book.name, '最新本机')
  assert.notEqual(app.sync.conflict.tag, old.tag)
  await app.sync.run()
  assert.equal(writes, 0)
  assert.equal(snapshot().book.records.length, 0)
  assert.equal(app.storage.previous(), null)
})

test('首次连接没有共同基准时，每个不同编号都要明确选择，合并后保留两个原版本', async () => {
  const original = example()
  const local = structuredClone(original), remote = structuredClone(original)
  const one = local.records[0].id, two = local.records[1].id
  local.records[0].note = '只在手机上修改'
  remote.records[0].note = '云端已改'
  remote.records[1].id = 'newCloudRow'
  remote.name = '另一设备'
  const { app, receive, snapshot } = fixture(local)
  receive(remote)
  await app.sync.run({enable:true})
  const confirmed = app.sync.conflict
  assert.equal(confirmed.rows, 3)
  assert.equal(confirmed.settings, 1)
  const rows = app.sync.reviewRows(confirmed)
  assert.equal(rows.filter((r) => r.noRemote).length,1)
  assert.equal(rows.filter((r) => r.noLocal).length,1)
  assert.match(rows.find((r) => r.id === two).difference,/仅本机/)
  await app.sync.run({ choice:{rows:{[one]:'local'},settings:'remote'},confirmed })
  assert.match(app.sync.problem,/每笔差异/)
  assert.deepEqual(snapshot().book,remote)
  assert.deepEqual(app.book,local)
  const choices = {rows:{[one]:'local',[two]:'local',newCloudRow:'remote'},settings:'remote'}
  await app.sync.run({choice:choices,confirmed})
  assert.equal(app.sync.problem,'')
  assert.equal(app.sync.conflict,null)
  assert.deepEqual(snapshot().book,app.book)
  assert.equal(app.book.name,remote.name)
  assert.equal(app.book.records.length,original.records.length + 1)
  assert.equal(app.book.records[0].note,'只在手机上修改')
  assert.ok(app.book.records.some((r)=>r.id==='newCloudRow'))
  assert.ok(app.book.records.some((r)=>r.id===two))
  app.restart()
  const [a,b] = app.storage.points()
  assert.deepEqual(app.storage.readPrevious(a.tag),local)
  assert.deepEqual(app.storage.readPrevious(b.tag),remote)
})

test('云端整本在逐笔确认前再次变化时不安装旧结果，新的逐笔选择允许明确放弃单边账单',async () => {
  const local = example(), remote = structuredClone(local)
  remote.records.pop()
  const id = local.records.at(-1).id
  const { app, receive, snapshot } = fixture(local)
  receive(remote)
  await app.sync.run({enable:true})
  const confirmed = app.sync.conflict
  const choice = {rows:{[id]:'remote'}}
  remote.records[1].note = '后来编辑'
  receive(remote)
  await app.sync.run({choice,confirmed})
  assert.notEqual(app.sync.conflict.reviewId,confirmed.reviewId)
  assert.deepEqual(app.book,local)
  assert.deepEqual(app.storage.points(),[])
  assert.deepEqual(snapshot().book,remote)
  choice.rows[remote.records[1].id] = 'remote'
  await app.sync.run({choice,confirmed:app.sync.conflict})
  assert.deepEqual(app.book,remote)
  assert.equal(snapshot().revision,2)
  assert.equal(app.storage.points().length,2)
})
