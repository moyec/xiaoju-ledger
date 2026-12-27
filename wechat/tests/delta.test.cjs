const test = require('node:test')
const assert = require('node:assert/strict')
const B = require('../miniprogram/lib/book')
const example = require('../miniprogram/lib/example')
const Delta = require('../miniprogram/lib/delta')
const createStorage = require('../miniprogram/lib/storage')
const Sync = require('../miniprogram/lib/sync')
const HEAD = 'orange.ledger.1'

function fixture() {
  const map = new Map()
  const disk = {
    getStorageSync: (k) => structuredClone(map.get(k)),
    setStorageSync: (k, v) => map.set(k, structuredClone(v)),
    removeStorageSync: (k) => map.delete(k),
  }
  const book = example()
  const storage = createStorage(disk)
  const state = { accountId: 'test', revision: 4, dirty: false, pending: '' }
  storage.save(book, state)
  const app = { book, storage, notifySync() {}, canReplaceBook: () => true }
  const api = {
    account: async () => 'test',
    changes: async () => ({ from: 4, revision: 4, mutationId: 'test_0004', reset: false, upserts: [], deletes: [], settings: null }),
  }
  app.sync = new Sync(app, api)
  const edit = (f) => {
    const next = structuredClone(app.book)
    f(next)
    storage.save(next)
    app.book = next
  }
  return { disk, map, book, state, storage, app, api, edit }
}

test('离线重复修改合并为最终一笔，撤销新增不上传', async () => {
  const { app, api, edit, storage, map } = fixture()
  let writes = 0
  api.push = async (_, request) => {
    writes++
    assert.equal(request.upserts.length, 1)
    assert.equal(request.upserts[0].entry.note, '最终备注')
    assert.equal(request.upserts[0].index, -1)
    assert.equal(request.settings, null)
    assert.ok(!('book' in request))
    return { revision: 5, mutationId: request.mutationId }
  }
  edit((b) => { b.records[1].note = '首次编辑' })
  edit((b) => { b.records[1].note = '最终备注' })
  edit((b) => b.records.unshift({ ...b.records[1], id: 'another' }))
  edit((b) => b.records.shift())
  assert.equal(map.size, 3)
  await app.sync.run()
  assert.equal(writes, 1)
  assert.equal(map.size, 2)
  assert.equal(storage.metadata().cloud.revision, 5)
})

test('新增又删除后只检查版本，不创建空提交', async () => {
  const { app, api, edit, storage } = fixture()
  let pulls = 0
  const read = api.changes
  api.changes = async () => { pulls++; return read() }
  api.push = async () => { throw Error('不应上传') }
  edit((b) => b.records.unshift({ ...b.records[1], id: 'another' }))
  edit((b) => b.records.shift())
  await app.sync.run()
  assert.equal(app.sync.problem, '')
  assert.equal(pulls, 1)
  assert.equal(storage.metadata().cloud.dirty, false)
})

test('增量回执到达前继续记账，下一次只传后续修改', async () => {
  const { app, api, edit, storage, map } = fixture()
  const received = []
  api.push = async (_, packet) => {
    received.push(packet)
    if (received.length === 1) edit((b) => { b.records[3].value = 18 })
    return { revision: packet.expectedRevision + 1, mutationId: packet.mutationId }
  }
  edit((b) => { b.records[2].value = 33 })
  await app.sync.run()
  assert.equal(received.length, 2)
  assert.deepEqual(received.map((c) => c.upserts.map((u) => u.entry.value)), [[33], [18]])
  assert.equal(storage.metadata().cloud.revision, 6)
  assert.equal(map.size, 2)
})

test('变更编号重复、下标越界或设置不完整时，拒绝写入本机', async () => {
  for (const bad of ['duplicate', 'index', 'settings']) {
    const { api, app, storage, book } = fixture()
    const prior = storage.metadata()
    const item = { entry: book.records[0], index: 0 }
    api.changes = async () => ({
      from: 4, revision: 5, mutationId: 'mutation_5', reset: false, deletes: [],
      upserts: bad === 'duplicate' ? [item, item] : [{ ...item, index: bad === 'index' ? 100 : 0 }],
      settings: bad === 'settings' ? {} : null,
    })
    await app.sync.run()
    assert.ok(app.sync.problem)
    assert.deepEqual(storage.metadata(), prior)
    assert.deepEqual(storage.load(), book)
  }
})

test('同时修改不同月份自动合并，同一笔冲突只处理争议项', () => {
  const book = example()
  const a = structuredClone(book), b = structuredClone(book)
  a.budgets['2026-01'] = { total: 1000, parts: {} }
  b.budgets['2026-02'] = { total: 9000, parts: {} }
  a.records[0].note = '本机'
  b.records[0].note = '云端'
  a.records[1].note = '保留这个'
  b.records[2].note = '也保留这个'
  const result = Delta.merge(book, a, b, 'remote')
  assert.equal(result.conflicts.count, 1)
  assert.deepEqual(result.conflicts.settings, [])
  assert.equal(result.book.budgets['2026-01'].total, 1000)
  assert.equal(result.book.budgets['2026-02'].total, 9000)
  assert.deepEqual(result.book.records.slice(0, 3).map((r) => r.note), ['云端', '保留这个', '也保留这个'])
})

test('保存合并结果时索引写入失败，原基准和待上传账本均可重新打开', () => {
  const { disk, storage, book, edit, state, map } = fixture()
  edit((b) => { b.records[1].note = '未上传' })
  const old = storage.load(), keys = [...map.keys()].sort()
  const write = disk.setStorageSync
  disk.setStorageSync = (k, v) => {
    if (k === HEAD) throw Error('磁盘已满')
    write(k, v)
  }
  assert.throws(() => storage.save(old, { ...state, revision: 5, dirty: true }, { baseBook: book }))
  assert.deepEqual([...map.keys()].sort(), keys)
  const restart = createStorage(disk)
  assert.deepEqual(restart.baseline(), book)
  assert.deepEqual(restart.load(), old)
  assert.equal(restart.metadata().cloud.revision, 4)
})

test('历史不足时重取完整基准，打开编辑表单时暂缓替换', async () => {
  const { app, api, storage, book } = fixture()
  api.changes = async () => ({ from: 4, revision: 510, reset: true })
  api.read = async () => ({ revision: 510, mutationId: 'test_0510', book: B.empty() })
  app.canReplaceBook = () => false
  await app.sync.run()
  assert.equal(app.sync.deferred, true)
  assert.deepEqual(storage.load(), book)
  app.canReplaceBook = () => true
  await app.sync.run()
  assert.deepEqual(storage.load(), B.empty())
  assert.equal(storage.metadata().cloud.revision, 510)
})

test('大批量导入和已有流水重排使用整本模式，日常编辑不触发', () => {
  const book = example()
  const reversed = { ...book, records: [...book.records].reverse() }
  assert.equal(Delta.diff(book, reversed), null)
  const bulk = { ...book, records: Array.from({ length: Delta.LIMIT + 1 }, (_, i) => ({ ...book.records[0], id: 'r' + i })) }
  assert.equal(Delta.diff(B.empty(), bulk), null)
  assert.equal(Delta.empty(Delta.diff(book, structuredClone(book))), true)
})

// 将两台设备各自保存的最终状态构造成现有服务端的增量响应。
function twoDevices(changeLocal, changeRemote) {
  const f = fixture(), remote = structuredClone(f.book), pushes = []
  f.edit(changeLocal)
  changeRemote(remote)
  B.validateBackup(remote)
  const rev = { number: 5 }
  f.api.changes = async (_, from) => {
    const delta = Delta.diff(f.book, remote)
    return {
      ...delta, from, revision: rev.number, mutationId: 'edit_' + rev.number,
      firstMutationId: 'edit_5', reset: false,
      upserts: delta.upserts.map(({entry}) => ({ entry:structuredClone(entry), index:remote.records.indexOf(entry) })),
    }
  }
  f.api.push = async (_, request) => {
    pushes.push(request)
    return { revision:request.expectedRevision+1, mutationId:request.mutationId }
  }
  return { ...f, remote, pushes, rev, sync:f.app.sync }
}

test('多页混合选择保留本机、云端、删除和设置，未冲突项自动合并；两个恢复点可重启读取且能分别清理', async () => {
  const f = twoDevices((l) => {
    for (let i=0;i<8;i++) l.records[i].note = '本机草莓' + i
    l.records[8].note = '仅本机更新'
    l.records.splice(6,1)
    l.name = '本机名称'
  }, (r) => {
    for (let i=0;i<8;i++) r.records[i].note = '云端奶茶' + i
    r.records[9].note = '仅云端更新'
    r.records.splice(7,1)
    r.name = '云端名称'
  })
  const { book, app, sync, remote, pushes, storage, disk, map } = f
  const local = structuredClone(app.book)
  await sync.run({ retry:true })
  const c = sync.conflict
  assert.equal(c.rows,8)
  assert.equal(c.settings,1)
  assert.equal(c.automatic,2)
  assert.equal(c.examples.length,3)
  assert.doesNotMatch(JSON.stringify(sync.view()), /本机草莓|云端奶茶|test_0004/)
  const rows = sync.reviewRows(c)
  assert.equal(rows.length,8)
  assert.equal(rows.filter((r)=>r.noLocal).length,1)
  assert.equal(rows.filter((r)=>r.noRemote).length,1)
  assert.match(sync.reviewDetail(c, rows[0].id), /本机草莓0[\s\S]*云端奶茶0/)
  const picks = {}
  for (let i=0;i<8;i++) picks[book.records[i].id] = i%2 ? 'remote' : 'local'
  await sync.run({choice:{rows:picks,settings:'remote'}, confirmed:c})
  assert.equal(sync.problem,'')
  assert.equal(sync.conflict,null)
  assert.equal(sync.pendingReview,null)
  assert.throws(()=>sync.reviewDetail(c, rows[0].id))
  assert.equal(pushes.length,1)
  assert.equal(pushes[0].expectedRevision,5)
  assert.deepEqual(pushes[0].deletes, [book.records[6].id])
  assert.equal(app.book.name,remote.name)
  assert.deepEqual(app.book.records.slice(0,8).map((v)=>v.note),[
    '本机草莓0','云端奶茶1','本机草莓2','云端奶茶3','本机草莓4','云端奶茶5','仅本机更新','仅云端更新',
  ])
  assert.deepEqual(storage.load(),app.book)
  const restart = createStorage(disk), [a,b] = restart.points()
  assert.equal(a.source,'mergeLocal')
  assert.equal(b.source,'mergeCloud')
  assert.deepEqual(restart.readPrevious(a.tag), local)
  assert.deepEqual(restart.readPrevious(b.tag), remote)
  assert.equal(map.size,4)
  restart.clearPrevious(a.tag)
  assert.equal(restart.previous().tag,b.tag)
  assert.throws(()=>restart.readPrevious(a.tag))
  assert.deepEqual(restart.readPrevious(b.tag),remote)
  restart.clearPrevious(b.tag)
  assert.equal(map.size,2)
  assert.equal(restart.previous(),null)
})

test('缺选、非法选择、额外编号、原型属性及漏选设置均不能保存或激活上传', async () => {
  const f = twoDevices((l)=>{ l.records[0].value=65; l.name='一个' }, (r)=>{ r.records[0].value=66; r.name='另一个' })
  const { app, sync, storage, pushes, book } = f
  const id = book.records[0].id, initial = storage.metadata()
  await sync.run({ retry:true })
  const confirmed = sync.conflict
  const row = { [id]:'remote' }
  for (const rows of [{},[],null,{[id]:'neither'},{...row,other:'local'},Object.create(row)]) {
    await sync.run({choice:{rows,settings:'local'},confirmed})
    assert.match(sync.problem,/选择|核对/)
    assert.deepEqual(storage.metadata(),initial)
  }
  await sync.run({choice:{rows:row},confirmed})
  assert.match(sync.problem,/设置/)
  assert.equal(pushes.length,0)
  assert.equal(app.book.records[0].value,65)
  assert.equal(storage.previous(),null)
  await sync.run({choice:{rows:row,settings:'remote'},confirmed})
  assert.equal(app.book.records[0].value,66)
  assert.equal(sync.problem,'')
  assert.equal(sync.conflict,null)
  assert.equal(pushes.length,0)
  assert.equal(storage.points().length,2)
  assert.equal(storage.baseline(),null)
})

test('确认期间云端重写、本机变更或代次切换均拒绝套用旧选择，金额隐藏时不显示金额和备注', async () => {
  const f = twoDevices((l)=>{ l.records[0].note='本机隐私' }, (r)=>{ r.records[0].note='云端隐私';r.hide=true })
  const { app, sync, storage, pushes, book, rev, edit } = f
  const id = book.records[0].id, choice = {rows:{[id]:'remote'}}
  await sync.run({retry:true})
  const first = sync.conflict
  assert.doesNotMatch(sync.reviewDetail(first,id), /隐私|32\.00/)
  assert.match(sync.reviewDetail(first,id),/••••/)
  rev.number++
  await sync.run({choice,confirmed:first})
  const second = sync.conflict
  assert.notEqual(first.reviewId,second.reviewId)
  edit((l)=>{ l.records[3].note='刚刚又记了一笔' })
  assert.deepEqual(sync.reviewRows(second),[])
  await sync.run({choice,confirmed:second})
  const third = sync.conflict
  assert.notEqual(third.tag,second.tag)
  sync.pause()
  await sync.run({choice,confirmed:third,retry:true})
  assert.notEqual(sync.conflict.reviewId,third.reviewId)
  assert.equal(pushes.length,0)
  assert.equal(storage.previous(),null)
  assert.equal(app.book.records[0].note,'本机隐私')
  assert.equal(app.book.records[3].note,'刚刚又记了一笔')
})

test('双恢复点提交过程中任一块或索引写入失败，都完整保留原账、之前的恢复点和增量基准', async () => {
  for (const failure of [1,2,3]) {
    const { sync, storage, disk, map, app, book, pushes } = twoDevices(
      (l)=>{l.records[0].note='改左'; l.records[1].note='左边第二笔'},
      (r)=>{r.records[0].note='改右'; r.records[1].note='右边第二笔'})
    storage.keepRemote(B.empty())
    const keys = [...map.keys()].sort(), prior = storage.previous()
    await sync.run({retry:true})
    const choice = {rows:{[book.records[0].id]:'local',[book.records[1].id]:'remote'}}
    const setter = disk.setStorageSync
    let step = 0
    disk.setStorageSync = (...params)=>{ if (++step === failure) throw Error('full'); setter(...params) }
    await sync.run({choice,confirmed:sync.conflict})
    assert.match(sync.problem,/存储空间/)
    assert.equal(pushes.length,0)
    assert.deepEqual([...map.keys()].sort(),keys)
    assert.deepEqual(storage.load(),app.book)
    assert.deepEqual(storage.baseline(),book)
    assert.deepEqual(storage.previous(),prior)
    assert.deepEqual(storage.readPrevious(prior.tag),B.empty())
    disk.setStorageSync = setter
    await sync.run({choice,confirmed:sync.conflict})
    assert.equal(pushes.length,1)
    assert.equal(storage.points().length,2)
  }
})

test('混合结果会造成退款超过原支出时拒绝保存，修正该笔后可继续', async () => {
  const X = require('../miniprogram/lib/extras')
  const {sync,storage,pushes,book,app} = twoDevices(
    (l)=>{ l.records[0].value=100 },
    (r)=>{ r.records[0].value=500; X.edit(r).refunds.push({id:'refundA',record:r.records[0].id,date:r.records[0].date,value:400,note:''}) })
  await sync.run({retry:true})
  const confirmed = sync.conflict, id = book.records[0].id
  await sync.run({choice:{ rows:{[id]:'local'} },confirmed})
  assert.match(sync.problem,/退款/)
  assert.equal(pushes.length,0)
  assert.equal(app.book.records[0].value,100)
  assert.equal(storage.previous(),null)
  await sync.run({choice:{ rows:{[id]:'remote'} },confirmed})
  assert.equal(sync.problem,'')
  assert.equal(app.book.records[0].value,500)
  assert.equal(app.book.extras.refunds[0].value,400)
})

test('统一保留本机时只写一次云端基准，上传失败重启后还能读取云端恢复点', async () => {
  const {api,sync,app,storage,remote,disk,map} = twoDevices(
    (l)=>{ l.records[0].note='本机修改' }, (r)=>{ r.records[0].note='另一台修改' })
  await sync.run({retry:true})
  api.push = async () => { throw Error('模拟网络超时') }
  await sync.run({choice:'local',confirmed:sync.conflict})
  assert.equal(sync.problem,'模拟网络超时')
  assert.equal(app.book.records[0].note,'本机修改')
  assert.equal(storage.previous().source,'cloud')
  const restart = createStorage(disk)
  assert.deepEqual(restart.readPrevious(restart.previous().tag),remote)
  assert.deepEqual(restart.baseline(),remote)
  assert.equal(map.size,3)
  restart.clearPrevious(restart.previous().tag)
  assert.deepEqual(restart.baseline(),remote)
  assert.equal(map.size,3)
})

test('冲突项之外的自动合并也存在引用问题时，可以改为核对整本差异而不提前覆盖任何一端',async()=>{
  const f=twoDevices((l)=>{
    l.records[0].note='本机备注'
    l.categories=l.categories.filter((c)=>c.id!=='medical')
  },(r)=>{
    r.records[0].note='云端备注'
    r.records.push({...r.records[0],id:'medicine',cat:'medical',note:'药品'})
  })
  const { sync, book, api, remote, pushes, app }=f
  api.read=async()=>({revision:5,mutationId:'edit_5',book:structuredClone(remote)})
  await sync.run({retry:true})
  const id=book.records[0].id
  await sync.run({choice:{rows:{[id]:'local'}},confirmed:sync.conflict})
  assert.equal(sync.conflict.incompatible,true)
  assert.equal(pushes.length,0)
  await sync.run({reviewAll:true,retry:true})
  assert.equal(sync.conflict.reviewAll,true)
  assert.equal(sync.conflict.rows,2)
  assert.equal(pushes.length,0)
  await sync.run({choice:{rows:{[id]:'local',medicine:'remote'},settings:'remote'},confirmed:sync.conflict})
  assert.equal(sync.problem,'')
  assert.equal(app.book.records[0].note,'本机备注')
  assert.equal(app.book.records.at(-1).cat,'medical')
  assert.equal(pushes.length,1)
})
