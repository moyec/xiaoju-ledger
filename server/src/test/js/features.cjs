// 使用原生客户端协议，验证两个独立身份、会员限制、共享、快照和退款约束。
const assert = require('node:assert/strict')
const B = require('../../../../wechat/miniprogram/lib/book')
const { catalog } = require('../../../../wechat/miniprogram/lib/member')
const createApi = require('../../../../wechat/miniprogram/lib/api')
const Delta = require('../../../../wechat/miniprogram/lib/delta')
const Manage = require('../../../../wechat/miniprogram/lib/manage')
const template = { id: 'breakfast', title: '早餐', kind: 'out', cat: 'food', method: 'p0', value: 800, note: '热豆浆' }
const rule = { ...template, id: 'daily', period: 'month', start: '2024-01-31', next: '2024-02-29', auto: false, paused: false }
const empty = () => ({ templates: [], rules: [], assets: [], movements: [], refunds: [], goal: 0 })
const entry = { id: 'lunch', cat: 'food', kind: 'out', method: 'p0', date: '2024-01-31', time: '12:00', value: 3600, note: '午餐' }
const refund = { id: 'back', record: 'lunch', date: '2024-02-01', value: 1200, note: '退菜' }
const movement = { id: 'transfer', type: 'transfer', src: 'p0', dest: 'p2', date: '2024-02-11', value: 888, note: '内部转账' }

module.exports = async function features({ base, login, request }) {
  const a = await login('spaceOwner')
  const b = await login('spaceGuest')
  const c = await login('spaceOther')
  const api = createApi({
    request: async ({ url, success, method, header, data }) => {
      assert.ok(url.startsWith(base))
      const token = (header.Authorization || '').slice(7)
      const result = await request(method, url.slice(base.length), token, data)
      success({ statusCode: result.status, data: result.data })
    },
    login() { throw Error('查看价格不应登录') },
  }, base)
  const prices = await catalog(api)
  assert.equal(prices.paymentAvailable, false)
  assert.equal(prices.iosAvailable, false)
  assert.deepEqual(prices.plans.map((p) => p.price), ['¥3', '¥8', '¥18'])
  async function call(who, method, route, payload, status = 200) {
    const r = await request(method, route, who.token, payload)
    assert.equal(r.status, status, route + ' ' + JSON.stringify(r.data).slice(0, 180))
    return r.data
  }
  const get = (u, p, status) => call(u, 'GET', p, undefined, status)
  const post = (u, p, data, status) => call(u, 'POST', p, data || {}, status)
  const put = (u, p, data, status) => call(u, 'PUT', p, data, status)
  const save = (u, book, rev = 0, status = 200, url = '/ledger') =>
    put(u, url, { expectedRevision: rev, mutationId: B.id(), book }, status)
  // 反馈使用本人账户，与会员、日常账本及家庭成员权限相互独立。
  assert.equal((await request('GET', '/feedback', '')).status, 401)
  assert.deepEqual(await get(a, '/feedback'), { items: [], nextBefore: 0 })
  const form = { requestId: B.id(), category: 'issue', content: '  月报中的图例太小 🐱  ' }
  for (const change of [
    { requestId: 'x' }, { category: 'vip' }, { category: null }, { content: '\n  ' },
    { content: 'x'.repeat(501) }, { content: 'x\u0001y' }, { content: null },
    { accountId: b.accountId }, { reply: '伪造回复' }, { speaker: 'STAFF' },
  ]) await post(a, '/feedback', { ...form, ...change }, 400)
  const [original, retry] = await Promise.all([1, 2].map(() => post(a, '/feedback', form)))
  assert.deepEqual(retry, original)
  assert.equal(original.content, form.content.trim())
  assert.equal(original.reply, null)
  assert.ok(Math.abs(Date.now() - original.createdAt) < 15000)
  assert.deepEqual(Object.keys(original).sort(), ['category', 'content', 'createdAt', 'id', 'lastAt', 'lastContent', 'lastMessageId', 'messageCount', 'repliedAt', 'reply', 'resolvedAt', 'speaker', 'state', 'unread'])
  assert.equal((await post(a, '/feedback', { ...form, content: '改写' }, 409)).code, 'FEEDBACK_CHANGED')
  assert.equal((await get(b, '/feedback')).items.length, 0)
  // 即使知道编号，其他用户也不能查询、补充或修改已读位置。提交方无法指定发言人。
  const thread = '/feedback/' + original.id
  const follow = { requestId: B.id(), content: '补充信息' }
  assert.equal((await get(b, thread + '/messages', 404)).code, 'NO_FEEDBACK')
  await post(b, thread + '/messages', follow, 404)
  await post(b, thread + '/read', { messageId: original.lastMessageId }, 404)
  await post(a, thread + '/messages', { ...follow, speaker: 'STAFF' }, 400)
  assert.equal((await get(a, thread + '/messages')).messages.length, 1)
  await get(a, '/feedback?before=-1', 400)
  const separate = await post(b, '/feedback', { ...form, category: 'idea', content: '显示年统计' })
  assert.notEqual(original.id, separate.id)
  assert.deepEqual((await get(a, '/feedback')).items, [original])
  assert.deepEqual((await get(b, '/feedback')).items, [separate])
  const ids = [original.id]
  for (let i = 1; i < 17; i++) {
    const row = await post(a, '/feedback', { requestId: B.id(), category: 'other', content: i === 1 ? '橘'.repeat(500) :
      i === 16 ? '希望能在「我的」里查看每次更新的内容。' : '建议 ' + i })
    ids.unshift(row.id)
  }
  const first = await get(a, '/feedback')
  assert.equal(first.items.length, 15)
  assert.equal(first.nextBefore, ids[14])
  const last = await get(a, '/feedback?before=' + first.nextBefore)
  assert.equal(last.nextBefore, 0)
  assert.deepEqual([...first.items, ...last.items].map((r) => r.id), ids)
  console.log('反馈鉴权、账户隔离、并发提交去重、字数边界和分页通过')
  // 模拟两个设备同步图标。增量合并要在同一事务里先移动引用再删除旧选项。
  const manager = await login('test-choices')
  const custom = B.empty()
  Manage.save(custom, { kind: 'out', name: '工作餐', icon: 'food' })
  Manage.save(custom, { payment: true, name: '餐卡', icon: 'voucher' })
  const cat = custom.categories.at(-1).id, method = custom.wallets.at(-1).id
  custom.records = [{ ...entry, cat, method }]
  custom.budgets = { '2024-01': { total: 9000, parts: { [cat]: 3300, food: 1700 } } }
  custom.extras = { ...empty(), rules: [{ ...rule, cat, method }], templates: [{ ...template, cat, method }], refunds: [refund] }
  await save(manager, custom)
  const edit = structuredClone(custom)
  Manage.save(edit, { editing: 'food', kind: 'out', icon: 'coffee', name: '日常餐饮' })
  Manage.save(edit, { editing: 'p0', payment: true, icon: 'envelope', name: '小金库' })
  Manage.save(edit, { editing: method, payment: true, icon: 'credit', name: '公司餐卡' })
  const push = (before, after, revision, status) => put(manager, '/ledger/changes',
    { expectedRevision: revision, mutationId: B.id(), ...Delta.diff(before, after) }, status)
  await push(custom, edit, 1)
  assert.deepEqual(Delta.apply(custom, await get(manager, '/ledger/changes?since=1')), edit)
  assert.deepEqual((await get(manager, '/ledger')).book, edit)
  const badIcon = structuredClone(edit)
  badIcon.wallets[0].icon = 'unknown'
  await push(edit, badIcon, 2, 400)
  await push(edit, { ...edit, wallets: edit.wallets.filter((w) => w.id !== 'p0') }, 2, 400)
  assert.deepEqual((await get(manager, '/ledger')).book, edit)
  const merged = structuredClone(edit)
  Manage.remove(merged, false, cat, 'food')
  Manage.remove(merged, true, method, 'p0')
  await push(edit, merged, 2)
  assert.deepEqual(Delta.apply(edit, await get(manager, '/ledger/changes?since=2')), merged)
  assert.deepEqual((await get(manager, '/ledger')).book, merged)
  assert.equal(merged.budgets['2024-01'].parts.food, 5000)
  assert.equal(merged.records[0].method, 'p0')
  assert.deepEqual(merged.extras.refunds, [refund])
  console.log('自建分类和支付图标跨端增量、默认项保护、关联账单模板周期预算迁移通过')
  assert.equal((await get(a, '/books')).length, 1)
  assert.equal((await post(a, '/vip/orders', { planCode: 'quarter', code: 'x', quote: 'unknown', requestId: 'request01' }, 503)).code,
    'PAYMENT_DISABLED')
  assert.equal((await get(a, '/reminder')).templateId, '')
  await post(a, '/reminder', { code: 'x', receiptId: 'request01', time: '12:00', templateId: 'fake' }, 503)
  const family = { title: '一家人', kind: 'family' }
  await post(a, '/books', family, 403)
  const book = B.empty()
  book.records = [entry]
  book.extras = { ...empty(), templates: [template], rules: [rule], refunds: [refund],
    assets: [{ id: 'p0', type: 'cash', initial: -73 }] }
  const invalid = async (mutate, status = 400) => {
    const test = structuredClone(book)
    mutate(test.extras)
    await save(a, test, 0, status)
  }
  await invalid((x) => { x.templates = ['a','b','c','d'].map((id) => ({ ...template, id })) }, 403)
  await invalid((x) => { x.rules.push({ ...rule, id: 'more' }) }, 403)
  await invalid((x) => { x.rules[0].next = '2024-02-28' })
  await invalid((x) => { x.movements.push(movement) }, 403)
  await invalid((x) => { x.refunds.push({ ...refund, id: 'more', value: 2401 }) })
  await invalid((x) => { x.refunds[0].date = '2023-01-01' })
  await invalid((x) => { x.assets[0].initial = 10000000000 })
  await save(a, book)
  await get(a, '/reports/compare?from=2024-01&to=2024-12', 403)
  assert.deepEqual((await get(a, '/ledger')).book, book)
  for (const change of [
    { upserts: [], deletes: ['lunch'] },
    { upserts: [{ entry: { ...entry, value: 1000 }, index: -1 }], deletes: [] },
  ]) await put(a, '/ledger/changes', { expectedRevision: 1, mutationId: B.id(), settings: null, ...change }, 400)
  assert.equal((await get(a, '/ledger')).revision, 1)
  console.log('客户端从数据库获取会员价格、默认禁用外部能力、免费上限、关联退款与增量修改保护通过')
  const results = await Promise.all([1, 2].map(() => request('POST', '/vip/trial', a.token, {})))
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  let complete = structuredClone(book)
  complete.extras.movements.push(movement)
  complete.extras.movements.push({ ...movement, id: 'balance', type: 'adjust', src: '', value: -600 })
  complete.extras.assets.push({ id: 'p2', type: 'credit', initial: -3000 })
  complete.extras.movements.push({ ...movement, id: 'repayment', type: 'repay' })
  complete.extras.goal = 1800000
  complete.extras.templates = ['x','y','z','w'].map((id) => ({ ...template, id }))
  complete.extras.rules.push({ ...rule, id: 'annual', period: 'year', next: '2025-01-31' })
  const change = { expectedRevision: 1, mutationId: B.id(), ...Delta.diff(book, complete) }
  await put(a, '/ledger/changes', change)
  assert.deepEqual((await get(a, '/ledger')).book, complete)
  const patch = await get(a, '/ledger/changes?since=1')
  assert.deepEqual(Delta.apply(book, patch), complete)
  const h = '/books/' + a.accountId + '/history'
  const snapshots = await post(a, h)
  assert.equal(snapshots.length, 2)
  assert.ok(Math.abs(Date.now() - snapshots[0].createdAt) < 15000, '快照时间应与本机一致')
  assert.deepEqual((await get(a, h + '/' + snapshots[1].id)).book, book)
  await get(a, '/ledger?book=' + snapshots[1].id, 403)
  await get(b, h + '/' + snapshots[1].id, 403)
  for (let i = 2; i <= 7; i++) {
    await save(a, complete, i)
    await post(a, h)
  }
  assert.equal((await get(a, h)).length, 5)
  await get(a, h + '/' + snapshots[1].id, 400)
  console.log('并发试用、扩展账本分表与差量回传、快照版本和保留上限通过')
  const other = await post(a, '/books', { kind: 'private', title: '旅行' })
  const book2 = await post(a, '/books', family)
  const route = '/books/' + book2.id
  const url = '/ledger?book=' + book2.id
  await save(a, book, 0, 200, url)
  await get(b, url, 403)
  await get(b, '/ledger/changes?book=' + other.id + '&since=0', 403)
  await save(b, complete, 1, 403, url)
  const cancelled = await post(a, route + '/invite')
  const invitation = await post(a, route + '/invite')
  await post(b, '/books/join', { token: cancelled.token, alias: '家人' }, 400)
  await post(b, '/books/join', { token: invitation.token, alias: '家人' })
  await post(c, '/books/join', { token: invitation.token, alias: '被拒绝' }, 400)
  assert.deepEqual((await get(b, url)).book, book)
  assert.equal((await get(b, '/books')).length, 2)
  assert.equal((await get(a, route + '/members'))[0].alias, '家人')
  await post(b, route + '/invite', {}, 403)
  await get(b, route + '/history', 403)
  await save(b, complete, 1, 200, url)
  assert.deepEqual((await get(a, url)).book, complete)
  const totals = await get(a, '/reports/compare?from=2024-01&to=2024-12')
  assert.equal(totals.length, 3)
  assert.equal(totals.find((row) => row.id === book2.id).expense, 2400)
  assert.equal(totals.find((row) => row.id === other.id).count, 0)
  await get(b, '/reports/compare?from=2024-01&to=2024-12', 403)
  await get(a, '/reports/compare?from=2024-01&to=2025-01', 400)
  assert.equal((await get(b, '/ledger')).book, null)
  await call(a, 'DELETE', route + '/members/' + b.accountId, undefined, 204)
  await get(b, url, 403)
  await save(b, book, 2, 403, url)
  console.log('多账本隔离、家庭邀请失效与复用、成员协作、移除后禁止读写通过')

  const del = (u, path, status = 204) => call(u, 'DELETE', path, undefined, status)
  await del(a, '/books/' + a.accountId, 400)
  await del(a, '/books/' + snapshots[0].id, 403)
  await del(b, '/books/' + other.id, 403)
  await del(a, '/books/' + other.id)
  assert.equal((await get(a, '/books/trash'))[0].id, other.id)
  assert.equal((await get(b, '/books/trash')).length, 0)
  await post(b, '/books/' + other.id + '/restore', {}, 404)
  const personal = await post(a, '/books/' + other.id + '/restore')
  assert.equal(personal.generation, 1)
  assert.equal((await get(a, '/ledger?book=' + other.id + '&generation=1')).book, null)
  await del(a, '/books/' + other.id, 403)

  const again = await post(a, route + '/invite')
  await post(b, '/books/join', { token: again.token, alias: '家人' })
  const unused = await post(a, route + '/invite')
  const archived = await post(a, route + '/history')
  await del(b, route, 403)
  await get(b, route + '/access', 204)
  await del(a, route)
  for (const user of [a, b]) {
    assert.ok(!(await get(user, '/books')).some((r) => r.id === book2.id))
    assert.equal((await get(user, url, 403)).code, 'BOOK_ACCESS')
    await get(user, route + '/access', 403)
    await get(user, '/ledger/changes?book=' + book2.id + '&since=0', 403)
    await save(user, complete, 2, 403, url)
    await put(user, '/ledger/changes?book=' + book2.id, change, 403)
    await get(user, route + '/history/' + archived[0].id, 403)
  }
  await post(a, route + '/invite', {}, 403)
  await put(a, route, { title: '不能改名' }, 403)
  assert.equal((await get(b, '/books/trash')).length, 0)
  const [deleted] = await get(a, '/books/trash')
  assert.equal(deleted.id, book2.id)
  assert.equal(deleted.expiresAt - deleted.deletedAt, 30 * 86400000)
  assert.equal(deleted.generation, 0)
  assert.equal((await get(a, '/reports/compare?from=2024-01&to=2024-12')).length, 2)
  await post(b, route + '/restore', {}, 404)
  const restored = await post(a, route + '/restore')
  assert.equal(restored.kind, 'family')
  assert.equal(restored.generation, 1)
  await post(a, route + '/restore', {}, 404)
  await post(c, '/books/join', { token: unused.token, alias: '旧邀请' }, 400)
  await get(b, url + '&generation=1', 403)
  assert.equal((await get(a, route + '/members?generation=1')).length, 0)
  assert.equal((await get(a, '/books/trash')).length, 0)
  assert.deepEqual((await get(a, url + '&generation=1')).book, complete)
  assert.deepEqual((await get(a, route + '/history?generation=1')), archived)
  assert.equal((await get(a, '/reports/compare?from=2024-01&to=2024-12')).length, 3)
  const fresh = await post(a, route + '/invite?generation=1')
  const joined = await post(b, '/books/join', { token: fresh.token, alias: '重聚' })
  assert.equal(joined.generation, 1)
  await save(b, book, 2, 403, url)
  assert.deepEqual((await get(b, url + '&generation=1')).book, complete)
  await save(b, book, 2, 200, url + '&generation=1')
  await del(b, route + '/members/' + b.accountId + '?generation=1')
  assert.deepEqual((await get(a, url + '&generation=1')).book, book)
  assert.deepEqual((await get(a, '/ledger')).book, complete)
  assert.equal((await get(b, '/ledger')).book, null)
  console.log('空账本与家庭账本回收、成员撤权、旧邀约失效、完整恢复和重新邀请通过')
}
