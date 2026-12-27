const test = require('node:test')
const assert = require('node:assert/strict')
const Feedback = require('../miniprogram/lib/feedback')

function setup(t) {
  const path = require.resolve('../miniprogram/pages/main/index')
  const calls = []
  const app = { member:{owner:'owner'}, demo:false, api:{
    async call(...args) { calls.push(args); return {items:[],unread:true} },
  }, accountOwner() { return this.member.owner } }
  let page
  global.Page = (s) => { page={ ...s, visible:true, setData(values) { Object.assign(this.data,values) } } }
  global.getApp = () => app
  require(path)
  t.after(() => {
    page.onHide()
    delete global.Page
    delete global.getApp
    delete require.cache[path]
  })
  return { page, app, calls }
}

test('首页用汇总未读而非当前页，新请求节流，断网保留同一人的提示，切换到本机或示例不请求', async (t) => {
  const { app, page, calls } = setup(t)
  await page.checkReplies()
  await page.checkReplies()
  assert.deepEqual(calls, [['owner','GET','/feedback?recent=true']])
  assert.equal(page.data.feedbackUnread,true)
  assert.equal(Feedback.unread({items:[{unread:true}],unread:false}),false)
  assert.equal(Feedback.unread({items:[{unread:true}]}),true)
  app.feedbackBadge.at = 0
  app.api.call = async () => { throw Error('offline') }
  await page.checkReplies()
  assert.equal(page.data.feedbackUnread,true)
  app.demo = true
  await page.checkReplies()
  assert.equal(page.data.feedbackUnread,false)
  assert.equal(app.feedbackBadge,null)
  app.demo = false
  app.member.owner = ''
  app.api.call = async () => {calls.push('不应登录')}
  await page.checkReplies()
  assert.equal(calls.length,1)
  assert.equal(page.replyRequest,null)
})

test('首页隐藏、切身份时的未完成响应被丢弃，账号不一致时撤下红点', async (t) => {
  const { app, page } = setup(t)
  let resolve
  app.api.call = () => new Promise((done) => { resolve = done })
  const pending = page.checkReplies()
  await Promise.resolve()
  page.onHide()
  resolve({items:[],unread:true})
  await pending
  assert.equal(page.data.feedbackUnread,false)
  page.visible = true
  const other = page.checkReplies()
  await Promise.resolve()
  app.member.owner = 'other'
  resolve({items:[],unread:true})
  await other
  assert.equal(page.data.feedbackUnread,false)
  Feedback.setBadge(app,'other',true)
  app.feedbackBadge.at = 0
  app.api.call = async () => { throw Object.assign(Error('changed'),{ code:'ACCOUNT_MISMATCH' }) }
  await page.checkReplies()
  assert.equal(page.data.feedbackUnread,false)
  assert.equal(app.feedbackBadge,null)
})

test('在已读回执返回前等待，随后按所有会话重算，最后一条未读消除后才清除红点', async (t) => {
  const { app, page } = setup(t)
  let resolve, left = 2
  app.member.call = async (method,path,data) => {
    assert.equal(method,'POST')
    assert.equal(path,'/feedback/71/read')
    assert.equal(data.messageId,5)
    return new Promise((done) => { resolve = done })
  }
  app.api.call = async () => ({ items:[],unread:left > 0 })
  for (const expected of [true,false]) {
    const post = Feedback.markRead(app,'owner',71,5)
    const read = Feedback.afterRead(app,'owner')
    left--
    resolve()
    assert.equal(await post,true)
    await read
    await page.checkReplies()
    assert.equal(page.data.feedbackUnread,expected)
    assert.equal(app.feedbackRead,null)
  }
})
