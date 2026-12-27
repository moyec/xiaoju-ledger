const test = require('node:test')
const assert = require('node:assert/strict')
const F = require('../miniprogram/lib/feedback')

function history(first = 1, last = 2, state = 'ANSWERED') {
  const messages = []
  for (let i = first; i <= last; i++) {
    messages.push({ id: i, content: '第' + i + '条消息', speaker: i % 2 ? 'USER' : 'STAFF', createdAt: Date.now() })
  }
  const item = {
    id: 71, category: 'issue', content: '旧手机如何同步', state, createdAt: Date.now(), lastAt: Date.now(),
    lastMessageId: last, messageCount: last, speaker: messages.at(-1).speaker, unread: last % 2 === 0,
  }
  return { messages, item, nextBefore: first > 1 ? first : 0 }
}
function open(t, call) {
  const app = { accountOwner() { return this.member.owner }, member: { owner: 'one', call }, demo: false }
  const file = require.resolve('../miniprogram/pages/conversation/index')
  let page
  global.getApp = () => app
  global.wx = { showToast() {}, getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }) }
  global.Page = (opts) => { page = { ...opts, setData(data) { Object.assign(this.data, data) } } }
  require(file)
  page.onLoad({ id: '71' })
  t.after(() => { page.onUnload(); delete global.Page; delete global.wx; delete global.getApp; delete require.cache[file] })
  return { app, page }
}
const input = (page, value) => page.type({ detail: { value } })

test('本人会话按顺序合并旧消息，轮询时不丢失已加载历史，已读只回执一次', async (t) => {
  const read = []
  let last = 42
  const { page } = open(t, async (method, path, form) => {
    if (method === 'POST') { assert.equal(path,'/feedback/71/read'); read.push(form.messageId); return }
    if (path.endsWith('?before=3')) return history(1,2)
    return history(last-39,last)
  })
  await page.onShow()
  await page.older()
  assert.equal(page.data.rows.length,42)
  last = 44
  await page.fetch('poll')
  await page.fetch('poll')
  assert.deepEqual(page.data.rows.map(r => r.id), Array.from({length:44},(_,i)=>i+1))
  assert.deepEqual(read, [42,44])
  assert.equal(page.data.rows[0].me,true)
  assert.equal(page.data.rows[1].agent,true)
  page.onHide()
  await page.fetch('poll')
  assert.deepEqual(read,[42,44])
})

test('回执丢失保留草稿，重发复用请求号，成功后可以再发相同的文字', async (t) => {
  const sent = []
  const { page } = open(t, async (method, path, form) => {
    if (method === 'GET') return history(1,1,'RESOLVED')
    sent.push(form)
    if (sent.length === 1) throw Error('响应丢失')
  })
  await page.onShow()
  input(page,'继续追问')
  await page.send()
  assert.equal(page.data.draft,'继续追问')
  await Promise.all([page.send(),page.send()])
  assert.deepEqual(sent[0],sent[1])
  assert.equal(page.data.draft,'')
  input(page,'继续追问')
  await page.send()
  assert.notEqual(sent[2].requestId,sent[1].requestId)
  assert.deepEqual(Object.keys(sent[2]).sort(),['content','requestId'])
})

test('换账号后清除消息和草稿，迟到的异步响应不能回写', async (t) => {
  let resolve, first = true
  const { page, app } = open(t, async () => {
    if (first) { first = false; return history(1,1) }
    return new Promise(r => { resolve = r })
  })
  await page.onShow()
  input(page,'这段话只属于原账户')
  const poll = page.fetch('poll')
  app.member.owner = 'other'
  resolve(history())
  await poll
  assert.deepEqual(page.data.rows,[])
  assert.equal(page.data.item,null)
  assert.equal(page.data.draft,'')
  assert.equal(page.attempt,null)
})

test('补充问题时仅发送请求号和正文，身份由当前会话确定', async (t) => {
  const sent = []
  const { page } = open(t, async (method, path, form) => {
    assert.equal(path, '/feedback/71/messages')
    if (method === 'GET') return history(1, sent.length ? 3 : 1)
    sent.push(form)
  })
  await page.onShow()
  input(page, '能再补充一下吗？')
  await page.send()
  assert.equal(sent.length, 1)
  assert.deepEqual(Object.keys(sent[0]).sort(), ['content', 'requestId'])
  assert.equal(page.data.rows[0].me, true)
  assert.equal(page.data.rows[1].me, false)
})

test('列表未读点与总数不受当前分页限制，标记已解决不改变最后一条消息的作者', async () => {
  const page = await F.list({call:async () => ({items:[history(1,3,'RESOLVED').item], total:17, unread:true, accepting:false})},10)
  assert.equal(page.total,17)
  assert.equal(page.unread,true)
  assert.equal(page.accepting,false)
  assert.equal(page.rows[0].agent,false)
  assert.equal(page.rows[0].status,'已解决')
})
