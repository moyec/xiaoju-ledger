const B = require('./book')
const createStorage = require('./storage')
const LedgerSync = require('./sync')

function writable(app) {
  return app.demo || !app.space || (!app.deletingSpace && app.space.writable && app.space.premiumUntil > Date.now())
}
function attach(app, api, storage, space, book) {
  app.sync.pause()
  app.storage = storage
  app.book = book
  app.space = space
  app.blocked = false
  app.undoId = ''
  app.sync = new LedgerSync(app, api)
  app.tab = 'ledger'
  app.month = app.today().slice(0, 7)
  if (app.watchSpace) app.watchSpace()
}

function generation(item) {
  const value = item.generation == null ? 0 : item.generation
  B.check(Number.isSafeInteger(value) && value >= 0, '账本状态无效，请重新加载')
  return value
}

function same(a, b) {
  return !!a && !!b && a.id === b.id && generation(a) === generation(b)
}

function route(item, tail = '') {
  B.check(item && /^[0-9a-f-]{36}$/.test(item.id), '请选择账本后重试')
  const version = generation(item)
  return '/books/' + item.id + tail + (version ? '?generation=' + version : '')
}

function main(app) {
  const store = app.mainStorage
  attach(app, app.api, store, null, store.load())
}
// 只有服务端刚刚确认访问权，才加载对应身份的本机缓存。默认账本不会被上传到新建空间。
async function switchTo(app, selected, api, base) {
  B.check(!app.demo && !app.deletingSpace && !app.sync.busy, '请先等待本次同步完成')
  const original = app.sync
  const owner = app.member.owner
  if (selected.kind === 'main') {
    if (app.space) main(app)
    await app.sync.run()
    return
  }
  B.check(owner && selected.id && /^[0-9a-f-]{36}$/.test(selected.id), '无效的账本编号')
  const version = generation(selected)
  const scoped = app.api.scoped(selected.id, version)
  // 从未恢复过的账本沿用原索引。恢复后使用新索引，不能加载此前的编辑、待提交数据或恢复点。
  const namespace = encodeURIComponent(base) + '.' + owner + '.' + selected.id + (version ? '.v' + version : '')
  const store = createStorage(api, base, namespace)
  const meta = store.metadata()
  const remote = await scoped.read(owner)
  B.check(app.sync === original && !original.busy && owner === app.member.owner && !app.demo, '账本状态已变化，请重试')
  B.check(Number.isSafeInteger(remote.revision) && remote.revision >= 0 &&
    (remote.revision ? !!remote.book : remote.book === null), '账本版本无效')
  let book
  if (!meta.tag) {
    book = remote.book ? B.validateBackup(remote.book) : B.empty()
    store.save(book, { accountId: owner, revision: remote.revision, dirty: false, pending: '', syncedAt: Date.now() })
  } else {
    B.check(meta.cloud && meta.cloud.accountId === owner, '此账本缓存属于其他账号')
    book = store.load()
  }
  attach(app, scoped, store, selected, book)
  if (meta.tag) await app.sync.run({ retry: true })
}
async function list(app) {
  B.check(!app.demo, '请退出示例账本再连接微信')
  const origin = app.sync, owner = app.member.owner
  const rows = await app.member.call('GET', '/books')
  B.check(!app.demo && origin === app.sync && owner === app.member.owner, '当前账本已变化，请重试')
  const main = rows.find((v) => v.kind === 'main' && v.id === app.member.owner)
  B.check(main, '请重新连接微信账号')
  app.mainTitle = main.title
  if (app.space) {
    const active = rows.find((v) => same(v, app.space))
    if (active) app.space = active
    else {
      app.space = { ...app.space, writable: false, revoked: true }
      app.closeRevokedSpace(app.space.id)
    }
  }
  return rows
}
function current(app) {
  if (app.demo) return '示例账本'
  return app.space ? app.space.title : app.mainTitle || '日常账本'
}
// 仅以服务端明确拒绝为依据。断网、超时和旧请求回包都不能关闭用户刚切换的账本。
async function checkAccess(app) {
  const space = app.space, sync = app.sync, owner = app.member.owner
  if (!owner || !space || app.demo || app.deletingSpace) return
  try {
    await app.member.call('GET', route(space, '/access'))
  } catch (e) {
    if (e.code === 'BOOK_ACCESS' && app.sync === sync && app.member.owner === owner &&
        !app.deletingSpace && same(space, app.space)) app.closeRevokedSpace(space.id)
  }
}

async function recycle(app, target) {
  const origin = app.sync, owner = app.member.owner
  B.check(owner && !app.demo && !app.deletingSpace && same(target, app.space) && app.space.owner &&
    target.owner && ['private', 'family'].includes(app.space.kind) && target.id !== owner, '只能删除自己创建的附加账本')
  const state = origin.view()
  B.check(!origin.busy && !state.conflict && !state.dirty && state.enabled && !state.problem,
    '请先在云端同步中处理未同步的修改')
  app.deletingSpace = target.id
  origin.pause()
  try {
    await app.member.call('DELETE', route(target))
    if (app.sync === origin && owner === app.member.owner && same(target, app.space)) {
      app.closeRevokedSpace(target.id, '账本已移入回收站', true)
    }
  } catch (e) {
    if (e.code === 'BOOK_ACCESS' && app.sync === origin && owner === app.member.owner) {
      app.closeRevokedSpace(target.id)
    }
    throw e
  } finally {
    app.deletingSpace = ''
  }
}

module.exports = { writable, switchTo, list, main, current, same, route, checkAccess, recycle }
