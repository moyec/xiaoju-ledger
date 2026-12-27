const test = require('node:test')
const assert = require('node:assert/strict')
const Feedback = require('../miniprogram/lib/feedback')
const when = Date.now()
const note = { id: 71, category: 'idea', content: '显示年报', createdAt: when, reply: null, repliedAt: null }
const event = (dataset) => ({ currentTarget: { dataset } })
const pageOf = (items, nextBefore = 0) => ({ items, nextBefore })

// 每个测试创建独立页面。只有微信壳和 HTTP 传输使用替身。
function setup(t, call) {
  const app = { accountOwner() { return this.member.owner }, member: { owner: 'person', call }, demo: false }
  const file = require.resolve('../miniprogram/pages/feedback/index')
  let page
  global.getApp = () => app
  global.wx = { showToast() {}, getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }) }
  global.Page = (opts) => { page = { ...opts, setData(data) { Object.assign(this.data, data) } } }
  t.after(() => { delete global.Page; delete global.wx; delete global.getApp; delete require.cache[file] })
  require(file)
  page.onLoad()
  return { app, page }
}

test('反馈仅提交类型、正文和请求号，改内容、改类型或换账号会换号', () => {
  const first = Feedback.draft('person', 'idea', '  显示年报\n')
  assert.equal(Feedback.draft('person', 'idea', note.content, first), first)
  assert.deepEqual(Object.keys(first.form).sort(), ['category', 'content', 'requestId'])
  for (const [owner, type, message] of [
    ['other', 'idea', note.content], ['person', 'issue', note.content], ['person', 'idea', '另外一个建议'],
  ]) assert.notEqual(Feedback.draft(owner, type, message, first).form.requestId, first.form.requestId)
  for (const bad of [' ', '\n', '字'.repeat(501), null]) assert.throws(() => Feedback.text(bad))
  assert.throws(() => Feedback.draft('person', 'vip', '建议'))
  assert.equal(Feedback.text('字'.repeat(500)).length, 500)
})

test('断网后在原页面重试沿用请求号，重复点击只发一次，回执与列表读取分开处理', async (t) => {
  const requests = []
  let fail
  const { page } = setup(t, async (method, route, body) => {
    assert.equal(route, method === 'GET' ? '/feedback?recent=true' : '/feedback')
    if (method === 'GET') {
      if (requests.length) throw Error('刷新失败')
      return pageOf([])
    }
    requests.push(body)
    if (requests.length === 1) return new Promise((_, reject) => { fail = reject })
    return note
  })
  await page.onShow()
  page.choose(event({ id: 'idea' }))
  page.input({ detail: { value: note.content } })
  const first = page.submit()
  await page.submit()
  assert.equal(requests.length, 1)
  fail(Error('网络超时'))
  await first
  assert.equal(page.data.message, note.content)
  assert.equal(page.data.problem, '网络超时')
  await page.submit()
  assert.deepEqual(requests[0], requests[1])
  assert.equal(page.data.message, '')
  assert.equal(page.data.mode, 'mine')
  assert.equal(page.data.problem, '刷新失败')
  assert.equal(page.data.rows[0].id, note.id)
  assert.equal(page.attempt, null)
})

test('翻页使用各自的游标，未定义的页面状态不会触发请求，回复始终按纯文本展示', async (t) => {
  const paths = []
  const answered = { ...note, reply: '<b>已收到</b>\n谢谢建议', repliedAt: when }
  const { page } = setup(t, async (method, path) => {
    paths.push(path)
    return path.includes('before=') ? pageOf([{ ...answered, id: 70 }]) : pageOf([note], 71)
  })
  await page.onShow()
  await page.change(event({ mode: 'unknown' }))
  assert.equal(page.data.mode, 'write')
  await page.change(event({ mode: 'mine' }))
  await page.turn(event({ direction: 'next' }))
  assert.equal(page.data.page, 2)
  assert.equal(page.data.rows[0].reply, answered.reply)
  await page.turn(event({ direction: 'prev' }))
  assert.equal(page.data.page, 1)
  assert.deepEqual(paths, ['/feedback?recent=true', '/feedback?recent=true', '/feedback?recent=true&before=71', '/feedback?recent=true'])
})

test('换账号时清空内容，未完成的请求不能把旧反馈写入新账号页面', async (t) => {
  let finish
  let delayed = false
  const { app, page } = setup(t, async () => {
    if (!delayed) return pageOf([note])
    return new Promise((resolve) => { finish = resolve })
  })
  await page.onShow()
  assert.equal(page.data.rows[0].content, note.content)
  delayed = true
  const task = page.change(event({ mode: 'mine' }))
  app.member.owner = ''
  await page.onShow()
  finish(pageOf([note]))
  await task
  assert.deepEqual(page.data.rows, [])
  assert.equal(page.data.logged, false)
})

test('从红点打开时复用云同步已授权的账号，进入我的反馈且不会另存登录标识', async (t) => {
  const { page, app } = setup(t, async (method, path) => {
    assert.equal(method,'GET')
    assert.equal(path,'/feedback?recent=true')
    return {...pageOf([note]),unread:true}
  })
  app.member.owner = ''
  app.accountOwner = () => 'cloudOwner'
  app.member.refresh = async (req) => {
    assert.deepEqual(req,{owner:'cloudOwner',share:true})
    app.member.owner='cloudOwner'
  }
  page.onLoad({mine:'1'})
  await page.onShow()
  assert.equal(page.data.mode,'mine')
  assert.equal(page.data.logged,true)
  assert.equal(page.data.rows[0].id,note.id)
  assert.equal(app.feedbackBadge.unread,true)
  assert.deepEqual(Object.keys(app.feedbackBadge).sort(),['at','owner','unread'])
})
