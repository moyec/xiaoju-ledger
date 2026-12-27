const B = require('./book')

const types = [
  { id: 'issue', label: '问题反馈' },
  { id: 'idea', label: '功能建议' },
  { id: 'other', label: '使用咨询' },
]

function text(value) {
  B.check(typeof value === 'string' && value.trim() && value.length <= 500, '请输入 1 到 500 个字')
  return value.trim()
}

// 只在本页内存中暂存这次提交的请求号。原内容重试复用，换账号或改内容时重新生成。
function draft(owner, category, value, last) {
  B.check(owner && types.some((t) => t.id === category), '请选择反馈类型')
  const content = text(value)
  if (last && last.owner === owner && last.form.category === category && last.form.content === content) return last
  return { owner, form: { category, content, requestId: B.id() } }
}

function time(ms) {
  const date = new Date(ms)
  return (B.date(date) === B.date(new Date()) ? '今天' : B.date(date).slice(5)) + ' ' + B.now(date)
}

function item(row) {
  const type = types.find((t) => t.id === row.category)
  const state = row.state || (row.reply ? 'ANSWERED' : 'PENDING')
  return {
    state, status: { PENDING: '待回复', ANSWERED: '已回复', RESOLVED: '已解决' }[state],
    lastMessageId: row.lastMessageId || 0, count: row.messageCount || (row.reply ? 2 : 1),
    unread: !!row.unread, last: row.lastContent || row.reply || row.content,
    lastAt: time(row.lastAt || row.repliedAt || row.createdAt).replace(/^今天 /, ''),
    agent: row.speaker ? row.speaker === 'STAFF' : !!row.reply,
    topic: Array.from(row.content).slice(0, 30).join('').replace(/\s+/g, ' '),
    id: row.id, label: type ? type.label : '其他', content: row.content, sent: time(row.createdAt),
    reply: row.reply || '', answered: row.repliedAt ? time(row.repliedAt) : '',
  }
}

function unread(page) {
  B.check(page && Array.isArray(page.items), '暂时无法查看反馈，请稍后再试')
  return page.unread == null ? page.items.some((i) => i.unread === true) : page.unread === true
}

// 首页只留当前身份的红点状态，不把正文或反馈列表写入本机。服务端的 unread 覆盖所有分页。
function ownerOf(app) {
  if (app.demo || app.blocked) return ''
  try {
    const owner = app.accountOwner()
    return app.member.owner && app.member.owner !== owner ? '' : owner
  } catch (e) {
    return ''
  }
}
function setBadge(app, owner, value) {
  if (owner && owner === ownerOf(app)) app.feedbackBadge = { owner, unread: value, at: Date.now() }
}
function badge(app) {
  const status = app.feedbackBadge
  return status && status.owner === ownerOf(app) ? status : null
}
// 返回列表和首页前等待当前会话的已读回执。失败时仍以服务端下一次查询为准。
async function afterRead(app, owner) {
  const task = app.feedbackRead
  if (task && task.owner === owner) await task.done
}
function markRead(app, owner, id, messageId) {
  const task = { owner }
  app.feedbackRead = task
  task.done = app.member.call('POST', '/feedback/' + id + '/read', { messageId })
    .then(() => true, () => false).then((ok) => {
      if (app.feedbackRead === task) {
        app.feedbackRead = null
        if (owner === ownerOf(app)) app.feedbackBadge = null
      }
      return ok
    })
  return task.done
}
async function list(member, before) {
  const path = '/feedback?recent=true' + (before ? '&before=' + before : '')
  const page = await member.call('GET', path)
  B.check(page && Array.isArray(page.items), '暂时无法查看反馈，请稍后再试')
  return {
    rows: page.items.map(item), next: page.nextBefore || 0,
    total: page.total == null ? page.items.length : page.total,
    unread: unread(page), accepting: page.accepting !== false,
  }
}

// 同一会话同一正文在失败重试时复用请求号。成功后立即丢弃，不把反馈写入本机账本。
function outgoing(owner, id, value, last) {
  const content = text(value)
  if (last && last.owner === owner && last.id === id && last.form.content === content) return last
  return { owner, id, form: { content, requestId: B.id() } }
}
function bubbles(messages) {
  return messages.map((m, i) => ({
    id: m.id, me: m.speaker === 'USER', agent: m.speaker === 'STAFF', content: m.content,
    time: !i || m.createdAt - messages[i - 1].createdAt > 180000 ? time(m.createdAt) : '',
  }))
}
module.exports = { types, text, draft, item, list, outgoing, bubbles, unread, ownerOf, badge, setBadge, afterRead, markRead }
