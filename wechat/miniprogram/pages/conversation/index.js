const U = require('../../lib/ui')
const Feedback = require('../../lib/feedback')
const B = require('../../lib/book')

// 页面只持有当前账户这一条会话。隐藏时停止轮询，切换账户后清除正文和草稿。
Page({
  ...U.basic(),
  data: {
    title: '反馈详情', ui: {}, item: null, rows: [], draft: '', problem: '',
    sending: false, loading: false, before: 0, anchor: '', nearBottom: true, updated: false,
  },
  onLoad(options) {
    this.id = Number(options.id)
    this.owner = getApp().member.owner
    this.messages = []
    this.epoch = 0
    this.setData({ ui: U.layout() })
  },
  onShow() {
    this.active = true
    if (!this.valid()) return this.clear()
    clearInterval(this.timer)
    this.timer = setInterval(() => this.fetch('poll'), 10000)
    return this.fetch('open')
  },
  onHide() {
    this.active = false
    clearInterval(this.timer)
    this.epoch++
    this.fetching = false
    this.setData({ loading: false, sending: false })
  },
  onUnload() {
    this.active = false
    clearInterval(this.timer)
    this.epoch++
  },
  valid() {
    const app = getApp()
    return this.active && !app.demo && this.owner && this.owner === app.member.owner &&
      Number.isSafeInteger(this.id) && this.id > 0
  },
  clear(problem = '请返回反馈列表，重新连接当前账号') {
    clearInterval(this.timer)
    this.messages = []
    this.fetching = false
    this.attempt = null
    this.epoch++
    this.setData({ item: null, rows: [], draft: '', sending: false, loading: false, problem })
  },
  live(epoch) {
    if (epoch !== this.epoch || !this.active) return false
    if (this.valid()) return true
    this.clear()
    return false
  },
  endpoint(before) {
    const params = []
    if (before) params.push('before=' + before)
    return '/feedback/' + this.id + '/messages' + (params.length ? '?' + params.join('&') : '')
  },
  async fetch(mode) {
    if (!this.valid()) { if (this.active) this.clear(); return }
    if (this.fetching || this.data.sending) return
    const older = mode === 'older'
    if (older && !this.data.before) return
    const epoch = this.epoch
    this.fetching = true
    if (mode !== 'poll') this.setData({ loading: true, problem: '' })
    try {
      const before = older ? this.data.before : 0
      const data = await getApp().member.call('GET', this.endpoint(before))
      if (!this.live(epoch)) return
      B.check(data && data.item && data.item.id === this.id && Array.isArray(data.messages), '会话读取失败，请重试')
      const item = Feedback.item(data.item)
      const previous = this.data.item
      if (mode === 'poll' && previous && previous.lastMessageId === item.lastMessageId &&
          previous.state === item.state && !this.data.problem) {
        if (item.unread && this.data.nearBottom) this.markRead(item)
        return
      }
      const prior = this.messages
      const incoming = data.messages
      const map = new Map(prior.map((m) => [m.id, m]))
      // 两次拉取之间超过一页时，从最新页重新建立连续窗口，避免跳过中间消息。
      const overlap = incoming.some((m) => map.has(m.id))
      if (!older && !overlap) map.clear()
      for (const row of incoming) map.set(row.id, row)
      this.messages = Array.from(map.values()).sort((a, b) => a.id - b.id)
      const bottom = !older && (this.data.nearBottom || mode === 'sent' || mode === 'open')
      const changed = previous && previous.lastMessageId !== item.lastMessageId
      this.setData({
        // 上翻期间若收到新消息，旧页不包含那些消息，保留已显示的游标，交给下一次轮询补全。
        item: older && previous ? previous : item, rows: Feedback.bubbles(this.messages),
        problem: '', updated: !!(!bottom && (changed || this.data.updated)),
        before: older || !overlap ? data.nextBefore : this.data.before,
        anchor: older && prior.length ? 'line-' + prior[0].id : bottom ? 'end-' + item.lastMessageId : '',
      })
      if (bottom) this.markRead(item)
    } catch (error) {
      if (!this.live(epoch)) return
      if (error.code === 'NO_FEEDBACK') this.clear(error.message)
      else this.setData({ problem: error.message || '暂时无法读取消息' })
    } finally {
      if (epoch === this.epoch) {
        this.fetching = false
        if (this.data.loading) this.setData({ loading: false })
      }
    }
  },
  markRead(item) {
    if (!item || !item.unread || !this.valid() || this.readId >= item.lastMessageId) return
    this.readId = item.lastMessageId
    Feedback.markRead(getApp(), this.owner, this.id, item.lastMessageId)
      .then((ok) => { if (!ok && this.readId === item.lastMessageId) this.readId = 0 })
  },
  scroll(e) {
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
    const available = info.windowHeight - this.data.ui.head - this.data.ui.safe - 155
    const nearBottom = e.detail.scrollHeight - e.detail.scrollTop - available < 75
    if (nearBottom !== this.data.nearBottom) {
      this.setData({ nearBottom, updated: !nearBottom && this.data.updated })
      if (nearBottom) this.markRead(this.data.item)
    }
  },
  bottom() {
    if (!this.data.item) return
    this.setData({ nearBottom: true, updated: false, anchor: 'end-' + this.data.item.lastMessageId })
    this.markRead(this.data.item)
  },
  older() { return this.fetch('older') },
  refresh() { return this.fetch('refresh') },
  type(e) {
    this.setData({ draft: e.detail.value })
  },
  async send() {
    if (this.data.sending || !this.data.item || !this.valid()) return
    if (!this.data.draft.trim()) return U.toast('请先填写内容')
    const epoch = ++this.epoch // 忽略发送前发出的轮询响应
    this.fetching = false
    this.setData({ sending: true, loading: false, problem: '' })
    try {
      this.attempt = Feedback.outgoing(this.owner, this.id, this.data.draft, this.attempt)
      await getApp().member.call('POST', this.endpoint(), this.attempt.form)
      if (!this.live(epoch)) return
      this.attempt = null
      this.setData({ draft: '', sending: false, nearBottom: true })
      await this.fetch('sent')
    } catch (error) {
      if (!this.live(epoch)) return
      if (error.code === 'NO_FEEDBACK') return this.clear(error.message)
      this.setData({ sending: false, problem: error.message || '发送失败，请重试' })
      if (error.code === 'FEEDBACK_CHANGED') {
        await this.fetch('refresh')
        this.attempt = null
        U.toast('有新消息，请核对后发送')
      }
    }
  },
})
