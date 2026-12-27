// 真实 HTTP + MySQL 测试。只向 JUnit 在本机分配的随机端口发送构造的账本。
const assert = require('node:assert/strict')
const B = require('../../../../wechat/miniprogram/lib/book')
const example = require('../../../../wechat/miniprogram/lib/example')
const recovery = require('../../../../wechat/miniprogram/lib/recovery')
const base = 'http://127.0.0.1:' + Number(process.argv[2]) + '/api/v1'

async function request(method, route, token, body) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  const res = await fetch(base + route, { method, headers, body: JSON.stringify(body) })
  const data = res.status === 204 ? null : await res.json()
  if (res.status >= 500 && !['REMINDER_DISABLED','PAYMENT_DISABLED'].includes(data?.code) && !body?.book?.categories?.some((c) => c?.id === 'test_rollback')) {
    console.error('服务异常', data.code, data.message)
  }
  return { status: res.status, data }
}
async function login(code) {
  const r = await request('POST', '/auth/wechat', '', { code })
  assert.equal(r.status, 200)
  assert.deepEqual(Object.keys(r.data).sort(), ['accountId', 'token'])
  return r.data
}
const read = (token) => request('GET', '/ledger', token)
const save = (token, change) => request('PUT', '/ledger', token, change)
const push = (token, change) => request('PUT', '/ledger/changes', token, change)
const pull = (token, since) => request('GET', '/ledger/changes?since=' + since, token)
const Delta = require('../../../../wechat/miniprogram/lib/delta')

async function importedLedgerChecks() {
  // 数据由真实部署脚本从两个构造的旧账本导入，校验完整对外协议。
  const book = {
    version: 1, name: '小橘🍊', hide: true,
    categories: [
      { id: 'FOOD', name: '旧餐饮', icon: 'food', kind: 'out', enabled: false },
      { id: 'salary', name: '工资', icon: 'salary', kind: 'in', enabled: true },
      { id: 'food', name: '餐饮', icon: 'food', kind: 'out', enabled: true },
    ],
    wallets: [{ id: 'p1', name: '现金', enabled: false }, { id: 'p0', name: '零钱', enabled: true }],
    records: [
      { id: 'r2', date: '2024-02-29', time: '00:00', kind: 'out', cat: 'FOOD', method: 'p1', value: 3200, note: '午饭🍊' },
      { id: 'r1', date: '2026-12-20', time: '23:59', kind: 'in', cat: 'salary', method: 'p0', value: 9999999999, note: '' },
    ],
    budgets: { '2024-02': { total: 500000, parts: { FOOD: 100, food: 9999 } }, '2026-12': { total: 9999999999, parts: {} } },
  }
  assert.deepEqual((await read('T'.repeat(43))).data, { revision: 12, mutationId: 'migration_001', book })
  assert.deepEqual((await read('U'.repeat(43))).data, {
    revision: 1, mutationId: 'migration_002', book: { ...book, hide: false, records: [], budgets: {} },
  })
  const original = (await request('GET', '/profile', 'T'.repeat(43))).data
  assert.equal(original.nickname, book.name)
  assert.equal(original.revision, 0)
  const retry = await save('T'.repeat(43), { expectedRevision: 11, mutationId: 'migration_001', book })
  assert.deepEqual(retry.data, { revision: 12, mutationId: 'migration_001' })
  console.log('导入后的会话、列表顺序、预算、空账本、金额与原回执逐项比对通过')
}

async function profileChecks() {
  const [phone, tablet, other] = await Promise.all([login('profile-a'), login('profile-a'), login('profile-b')])
  const view = (token) => request('GET', '/profile', token)
  const edit = (token, body) => request('PUT', '/profile', token, body)
  assert.equal((await view()).status, 401)
  const initial = (await view(phone.token)).data
  assert.match(initial.userNo, /^[1-9][0-9]*$/)
  assert.deepEqual(initial, { userNo: initial.userNo, nickname: '小橘同学', avatar: 'diary', revision: 0 })
  const before = (await view(other.token)).data
  assert.notEqual(initial.userNo, before.userNo)
  const changes = { nickname: '  杏子🍊  ', avatar: 'flower', revision: 0 }
  assert.equal((await edit('', changes)).status, 401)
  for (const patch of [{ nickname: '' }, { nickname: '  ' }, { nickname: 'a'.repeat(13) },
    { nickname: 'a\nb' }, { nickname:'\u200b' }, { avatar: '../diary' }, { avatar: 'https://example.org/a' },
    { userNo:before.userNo }, { accountId: other.accountId }, { revision: -1 }, { revision:undefined }]) {
    assert.equal((await edit(phone.token, { ...changes, ...patch })).status, 400)
  }
  const first = await edit(phone.token, changes)
  assert.equal(first.status, 200)
  assert.deepEqual(first.data, { userNo: initial.userNo, nickname: '杏子🍊', avatar:'flower', revision:1 })
  assert.deepEqual((await view(tablet.token)).data, first.data)
  const conflict = await edit(tablet.token, changes)
  assert.equal(conflict.status,409)
  assert.equal(conflict.data.code,'PROFILE_CHANGED')
  const race = await Promise.all([phone,tablet].map((session, index) =>
    edit(session.token, {nickname:'橘子'+index, avatar:index?'logo':'fish', revision:1})))
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409])
  const saved = race.find(r=>r.status===200).data
  assert.equal(saved.revision,2)
  assert.equal((await read(phone.token)).data.revision,0)
  assert.equal((await save(phone.token,{expectedRevision:0,mutationId:B.id(),book:example()})).status,200)
  assert.deepEqual((await view(tablet.token)).data,saved)
  assert.deepEqual((await view(other.token)).data,before)
  console.log('个人编号、旧昵称、头像白名单、微信账号隔离、无账本同步和多设备并发检查通过')
}

async function apiChecks() {
  await profileChecks()
  assert.equal((await read()).status, 401)
  assert.equal((await request('POST', '/auth/wechat', '', { openid: 'forged' })).status, 400)
  const [alice, second] = await Promise.all([login('alice'), login('alice')])
  const bob = await login('bob')
  assert.equal(alice.accountId, second.accountId)
  assert.notEqual(alice.accountId, bob.accountId)
  assert.notEqual(alice.token, second.token)
  assert.deepEqual((await read(alice.token)).data, { revision: 0, mutationId: null, book: null })

  const book = example()
  book.records[0].note = '茶点 🍊 & 🎂'
  book.records[1].value = 9999999999
  book.wallets[0].enabled = false
  const change = { expectedRevision: 0, mutationId: B.id(), book }
  assert.equal((await save(alice.token, change)).status, 200)
  assert.equal((await save(second.token, change)).data.revision, 1)
  assert.deepEqual((await read(second.token)).data.book, book)
  assert.equal((await read(bob.token)).data.book, null)
  assert.equal((await save(bob.token, { ...change, book: B.empty() })).status, 200)
  assert.deepEqual((await read(bob.token)).data.book, B.empty())
  console.log('微信身份绑定、会话隔离、重复提交、中文和表情往返通过')

  for (const bad of [
    (c) => {
      c.book.records[0].value = 0.5
    },
    (c) => {
      c.book.records[0].value = '123'
    },
    (c) => {
      c.book.records[0].value = 10000000000
    },
    (c) => {
      c.book.records[0].date = '2026-02-29'
    },
    (c) => {
      c.book.records[0].cat = 'salary'
    },
    (c) => {
      c.book.wallets = [null]
    },
    (c) => {
      c.accountId = bob.accountId
    },
    (c) => {
      delete c.book.hide
    },
    (c) => {
      c.book.budgets['2026-12'].total = 1
    },
  ]) {
    const invalid = structuredClone({ ...change, expectedRevision: 1 })
    bad(invalid)
    assert.equal((await save(alice.token, invalid)).status, 400, String(bad))
  }
  assert.equal((await read(alice.token)).data.revision, 1)
  const edits = ['小橘一', '小橘二'].map((name) => ({
    expectedRevision: 1,
    mutationId: B.id(),
    book: { ...book, name },
  }))
  const result = await Promise.all(edits.map((c) => save(alice.token, c)))
  assert.deepEqual(result.map((r) => r.status).sort(), [200, 409])
  const winner = edits[result.findIndex((r) => r.status === 200)]
  assert.equal((await save(alice.token, winner)).data.revision, 2)
  assert.equal((await save(alice.token, { ...winner, book })).status, 409)
  assert.deepEqual((await read(alice.token)).data.book, winner.book)
  assert.equal((await request('DELETE', '/auth/session', alice.token)).status, 204)
  assert.equal((await read(alice.token)).status, 401)
  assert.equal((await read(second.token)).status, 200)
  console.log('无效字段拒绝、并发版本保护、过期版本拒绝与退出登录通过')
}

// 复用实际 wx.request 适配器、分块存储和同步状态机，仅用 fetch 代替微信网络运行时。
function device(owner = 'device-owner', data = new Map()) {
  const createStorage = require('../../../../wechat/miniprogram/lib/storage')
  const createApi = require('../../../../wechat/miniprogram/lib/api')
  const LedgerSync = require('../../../../wechat/miniprogram/lib/sync')
  const traffic = []
  const wx = {
    getStorageSync: (k) => data.get(k),
    setStorageSync: (k, v) => data.set(k, structuredClone(v)),
    removeStorageSync: (k) => data.delete(k),
    login: ({ success }) => success({ code: owner }),
    request: ({ method, url, header, data, success, fail }) => {
      traffic.push({ method, route: url.slice(base.length), body: data })
      fetch(url, { method, headers: header, body: JSON.stringify(data) })
        .then(async (res) =>
          success({
            statusCode: res.status,
            data: res.status === 204 ? null : await res.json(),
          }),
        )
        .catch(fail)
    },
  }
  const app = {
    storage: createStorage(wx),
    traffic,
    restart: () => device(owner, data),
    book: B.empty(),
    notifySync() {},
    canReplaceBook: () => true,
    edit(book) {
      this.storage.save(book)
      this.book = book
    },
    update(change, options = {}) {
      const book = structuredClone(this.book)
      change(book)
      this.storage.save(book, undefined, options)
      this.book = book
      return true
    },
  }
  app.book = app.storage.load()
  app.sync = new LedgerSync(app, createApi(wx, base))
  return app
}

async function clientChecks() {
  const first = device()
  const other = device()
  first.edit(example())
  await first.sync.run({ enable: true })
  assert.equal(first.sync.view().problem, '')
  assert.equal(first.sync.view().enabled, true)
  await other.sync.run({ enable: true })
  assert.deepEqual(other.book, first.book)
  first.edit({ ...first.book, name: '更新昵称', hide: true })
  other.edit({ ...other.book, name: '本机昵称', records: other.book.records.slice(1) })
  await first.sync.run()
  await other.sync.run()
  assert.equal(other.sync.problem, '')
  assert.equal(other.sync.conflict.incremental, true)
  assert.equal(other.sync.conflict.count, 48)
  assert.equal(other.sync.conflict.diff.remoteOnly, 1)
  assert.equal(other.book.records.length, 47)
  await other.sync.run({ choice: 'local', confirmed: other.sync.conflict })
  assert.equal(other.book.hide, true)
  assert.equal(other.book.name, '本机昵称')
  const point = other.storage.previous()
  assert.equal(point.source, 'cloud')
  assert.deepEqual(other.storage.readPrevious(point.tag), first.book)
  await first.sync.run()
  assert.deepEqual(first.storage.load(), other.book)
  assert.equal(first.book.records.length, 47)
  assert.equal(first.storage.metadata().cloud.revision, 3)
  assert.equal(first.storage.previous(), null)
  const removed = other.book.records[0]
  recovery.remove(other, removed)
  await other.sync.run()
  await first.sync.run()
  assert.equal(first.book.records.length, 46)
  assert.equal(first.storage.recent().length, 0)
  assert.equal(other.storage.recent().length, 1)
  recovery.restore(other, removed.id)
  await other.sync.run()
  await first.sync.run()
  assert.equal(first.book.records.length, 47)
  assert.deepEqual(first.book.records[0], removed)
  assert.equal(first.storage.metadata().cloud.revision, 5)
  assert.equal(other.storage.recent().length, 0)
  assert.deepEqual(other.storage.previous(), point)
  console.log('双端对比、冲突前恢复点、本机删除记录隔离和跨设备恢复通过')
  assert.equal(JSON.stringify(first.storage.metadata()).includes('token'), false)
  await first.sync.disconnect()
  assert.equal(first.sync.view().enabled, false)
  console.log('小程序真实同步模块与 MySQL 的旧账迁移、换机、冲突确认、删除同步和关闭同步通过')
}

async function relationalChecks() {
  const a = await login('detail-owner')
  const b = await login('other-detail-owner')
  const book = B.empty()
  const row = { date: '2024-02-29', time: '00:00', kind: 'out', cat: 'food', method: 'p1', value: 1, note: '' }
  book.records = Array.from({ length: 10000 }, (_, i) => ({
    ...row, id: 'item' + i, value: i + 1, time: i % 2 === 0 ? '23:59' : '08:05',
  }))
  book.records[1].id = 'test_unchanged'
  book.records[2].id = 'Item0'
  book.records[3].note = "拿铁 🍊 ' / " + '\n' + '晚餐'
  book.budgets = {
    '2024-02': { total: 9999999999, parts: { food: 2000, shopping: 123 } },
    '2025-01': { total: 1, parts: {} },
  }

  async function put(token, expectedRevision, content) {
    return save(token, { expectedRevision, mutationId: B.id(), book: content })
  }
  const first = { expectedRevision: 0, mutationId: B.id(), book }
  const race = await Promise.all([save(a.token, first), save(a.token, first)])
  assert.ok(race.every((r) => r.status === 200 && r.data.revision === 1))
  assert.deepEqual((await read(a.token)).data.book, book)
  const other = { ...B.empty(), records: [{ ...row, method: 'pass', id: 'item0', value: 100 }] }
  other.wallets.push({ id: 'pass', name: '饭卡', enabled: true, icon: 'voucher' })
  assert.equal((await put(b.token, 0, other)).status, 200)

  const edited = structuredClone(book)
  edited.records.unshift({ ...row, id: 'latest', note: '新增' })
  edited.records[1].note = '修改备注'
  edited.records.splice(125, 1)
  edited.categories.reverse()
  edited.wallets.reverse()
  edited.budgets['2024-02'] = { total: 2000, parts: { food: 2000 } }
  delete edited.budgets['2025-01']
  assert.equal((await put(a.token, 1, edited)).status, 200)
  const before = (await read(a.token)).data
  assert.deepEqual(before.book, edited)
  assert.deepEqual((await read(b.token)).data.book, other)
  console.log('一万笔分批写入、并发首次重试、顺序、同名编号隔离和增删改未重写其他流水通过')

  const failed = structuredClone(edited)
  failed.name = '回滚测试'
  failed.records[0].value = 315
  failed.categories.push({ ...book.categories[0], id: 'test_rollback' })
  failed.budgets['2024-02'] = { total: 500, parts: { test_rollback: 100 } }
  // 隔离库在写入分类预算时抛错。表头、流水、分类和已替换的月预算都必须回到原值。
  const rejected = await put(a.token, 2, failed)
  assert.equal(rejected.status, 500)
  assert.equal(rejected.data.code, 'INTERNAL_ERROR')
  assert.deepEqual((await read(a.token)).data, before)

  const moved = structuredClone(other)
  moved.records[0].cat = 'shopping'
  moved.records[0].method = 'p2'
  moved.categories = moved.categories.filter((c) => c.id !== 'food')
  const withoutDefault = { ...moved, wallets: moved.wallets.filter((w) => w.id !== 'p1') }
  assert.equal((await put(b.token, 1, withoutDefault)).status, 400)
  moved.wallets = moved.wallets.filter((w) => w.id !== 'pass')
  moved.wallets.find((w) => w.id === 'p1').icon = 'envelope'
  moved.budgets = { '2024-02': { total: 9999999999, parts: { shopping: 9999999999 } } }
  moved.records.unshift({ ...moved.records[0], id: 'second' })
  assert.equal((await put(b.token, 1, moved)).status, 200)
  assert.deepEqual((await read(b.token)).data.book, moved)
  moved.records.reverse()
  assert.equal((await put(b.token, 2, moved)).status, 200)
  assert.deepEqual((await read(b.token)).data.book, moved)
  assert.equal((await put(b.token, 3, B.empty())).status, 200)
  assert.deepEqual((await read(b.token)).data.book, B.empty())
  assert.deepEqual((await read(a.token)).data, before)
  console.log('外键引用变更、流水重排、清空账本、分类预算失败后跨表事务回滚通过')
  const single = structuredClone(edited)
  single.records[9978].note = '只改这一笔'
  const packet = { expectedRevision: 2, mutationId: B.id(), ...Delta.diff(edited, single) }
  const size = (o) => Buffer.byteLength(JSON.stringify(o))
  assert.equal(packet.upserts.length, 1)
  assert.ok(size(packet) < 512)
  assert.equal((await push(a.token, packet)).status, 200)
  const received = (await pull(a.token, 2)).data
  assert.equal(received.upserts.length, 1)
  assert.equal(received.upserts[0].index, 9978)
  assert.deepEqual(Delta.apply(edited, received), single)
  assert.ok(size(received) < 512)
  console.log('一万笔修改单笔通过，原账本', size(single), '字节，增量上传', size(packet), '字节，下载', size(received), '字节')
}

async function incrementalChecks() {
  const { token } = await login('change-log')
  const other = await login('isolated')
  const original = example()
  const first = original.records[0]
  const originalChange = { expectedRevision: 0, mutationId: B.id(), book: original }
  await save(token, originalChange)
  const patch = (expectedRevision, entry) => ({
    expectedRevision, mutationId: B.id(), settings: null, deletes: [], upserts: [{ entry, index: -1 }],
  })
  assert.equal((await pull(null, 1)).status, 401)
  assert.equal((await pull(token, -1)).status, 400)
  assert.equal((await pull(token, 0)).data.reset, true)
  assert.equal((await pull(other.token, 1)).data.reset, true)
  const start = patch(1, { ...first, value: 5656 })
  const concurrent = await Promise.all([push(token, start), push(token, start)])
  assert.deepEqual(concurrent.map((v) => v.data.revision), [2, 2])
  const second = patch(2, { ...first, value: 8001 })
  assert.equal((await push(token, second)).status, 200)
  assert.deepEqual((await push(token, start)).data, { revision: 2, mutationId: start.mutationId })
  assert.equal((await push(token, { ...start, upserts: second.upserts })).status, 409)
  assert.equal((await push(token, patch(1, first))).status, 409)
  assert.equal((await push(other.token, start)).status, 409)
  const fetched = (await pull(token, 1)).data
  assert.equal(fetched.firstMutationId, start.mutationId)
  assert.equal(fetched.upserts.length, 1)
  assert.equal(fetched.upserts[0].entry.value, 8001)
  assert.equal(fetched.settings, null)
  const bad = patch(3, first)
  for (const invalid of [
    { ...bad, accountId: other.accountId }, { ...bad, deletes: [first.id] },
    { ...bad, upserts: [null] }, { ...bad, deletes: ['missing'] },
    patch(3, { ...first, kind: 'in' }), patch(3, { ...first, method: 'unknown' }),
    patch(3, { ...first, value: 0 }), patch(3, { ...first, id: 'absent' }),
    { ...bad, upserts: [{ entry: first, index: 0 }] }, { ...bad, upserts: [] },
    { ...bad, upserts: [{ entry: { ...first, id: 'newId' }, index: 987 }] },
    { ...bad, deletes: Array.from({ length: 501 }, (_, i) => 'r' + i) },
  ]) assert.equal((await push(token, invalid)).status, 400)
  const before = (await read(token)).data
  const broken = structuredClone(before.book)
  broken.records[0].note = '不能部分提交'
  broken.categories.push({ ...broken.categories[0], id: 'test_rollback' })
  broken.budgets['2024-12'] = { total: 1000, parts: { test_rollback: 1 } }
  const failed = { expectedRevision: 3, mutationId: B.id(), ...Delta.diff(before.book, broken) }
  assert.equal((await push(token, failed)).status, 500)
  assert.deepEqual((await read(token)).data, before)
  assert.equal(Delta.empty((await pull(token, 3)).data), true)
  const removed = { expectedRevision: 3, mutationId: B.id(), upserts: [], deletes: [first.id], settings: null }
  assert.equal((await push(token, removed)).status, 200)
  const tombstone = (await pull(token, 1)).data
  assert.deepEqual(tombstone.deletes, [first.id])
  assert.deepEqual(tombstone.upserts, [])
  assert.equal((await save(token, { ...originalChange, expectedRevision: 4, mutationId: B.id() })).status, 200)
  assert.equal((await pull(token, 4)).data.reset, true)
  const restored = (await read(token)).data.book
  assert.deepEqual(restored, original)
  console.log('增量合并、请求去重、越权隔离、非法输入拒绝、删除标记、回滚和整本覆盖后重建基准通过')
}

async function crossDeviceChecks() {
  let a = device('incremental-pair')
  const b = device('incremental-pair')
  a.edit(example())
  await a.sync.run({ enable: true })
  await b.sync.run({ enable: true })
  a.traffic.length = 0
  b.traffic.length = 0
  const add = (app, id) => app.update((book) => book.records.unshift({ ...book.records[0], id }))
  add(a, 'fromA')
  add(b, 'fromB')
  a.update((book) => { book.records[10].note = 'A 编辑' })
  b.update((book) => { book.records[11].note = 'B 编辑' })
  await Promise.all([a.sync.run(), b.sync.run()])
  await a.sync.run()
  await b.sync.run()
  assert.equal(a.sync.conflict, null)
  assert.equal(b.sync.conflict, null)
  assert.deepEqual(a.book, b.book)
  assert.equal(a.book.records.length, 50)
  assert.equal(a.book.records.filter((r) => ['A 编辑', 'B 编辑'].includes(r.note)).length, 2)
  const middle = a.book.records[18]
  recovery.remove(a, middle)
  await a.sync.run()
  await b.sync.run()
  assert.equal(b.book.records.length, 49)
  recovery.restore(a, middle.id)
  await a.sync.run()
  await b.sync.run()
  assert.deepEqual(b.book, a.book)
  assert.deepEqual(b.book.records[18], middle)
  for (const call of [...a.traffic, ...b.traffic]) {
    assert.ok(call.route.startsWith('/ledger/changes'), call.route)
    if (call.body) assert.ok(!call.body.book && call.body.settings === null)
  }
  // 同一笔一端删除、另一端修改，解决时仍保留两边各自新增的流水。
  const disputed = a.book.records[8]
  recovery.remove(a, disputed)
  add(a, 'leftOnly')
  b.update((book) => { book.records[8].note = '保留这一笔' })
  add(b, 'rightOnly')
  await a.sync.run()
  await b.sync.run()
  assert.equal(b.sync.conflict.rows, 1)
  const old = b.sync.conflict
  add(a, 'newer')
  await a.sync.run()
  await b.sync.run({ choice: 'local', confirmed: old })
  assert.notEqual(b.sync.conflict.revision, old.revision)
  await b.sync.run({ choice: 'local', confirmed: b.sync.conflict })
  await a.sync.run()
  assert.deepEqual(a.book, b.book)
  assert.equal(a.book.records.find((r) => r.id === disputed.id).note, '保留这一笔')
  for (const id of ['leftOnly', 'rightOnly', 'newer']) assert.ok(a.book.records.some((r) => r.id === id))
  assert.equal(a.storage.recent().length, 0)
  assert.equal(b.storage.previous().source, 'cloud')

  // 成功响应丢失后又离线编辑，再由另一台设备继续提交，重启后仍能分辨出已确认版本。
  const originalPush = a.sync.api.push
  a.sync.api.push = async (...args) => {
    await originalPush(...args)
    throw Error('模拟回执丢失')
  }
  a.update((book) => { book.records[6].note = '已提交' })
  await a.sync.run()
  assert.match(a.sync.problem, /回执丢失/)
  a.update((book) => { book.records[6].note = '后续离线编辑' })
  await b.sync.run()
  add(b, 'another')
  await b.sync.run()
  a = a.restart()
  await a.sync.run()
  await b.sync.run()
  assert.equal(a.sync.conflict, null)
  assert.deepEqual(a.book, b.book)
  assert.equal(b.book.records.filter((r) => r.note === '后续离线编辑').length, 1)
  assert.equal(b.book.records[0].id, 'another')
  assert.equal(a.storage.metadata().cloud.dirty, false)
  assert.equal(a.storage.baseline(), null)
  assert.equal(a.storage.baseline(true), null)
  assert.ok(a.traffic.every((t) => t.route !== '/ledger'))
  console.log('双端不同笔自动合并、同笔删除与修改冲突、过期确认、居中恢复、断网丢回执与重启续传通过')
}

importedLedgerChecks()
  .then(apiChecks)
  .then(relationalChecks)
  .then(incrementalChecks)
  .then(crossDeviceChecks)
  .then(clientChecks)
  .then(() => require('./features.cjs')({ base, login, request }))
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
