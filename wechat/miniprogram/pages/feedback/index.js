const U = require('../../lib/ui')
const Feedback = require('../../lib/feedback')

Page({
  ...U.basic(),
  data: {
    ui: {}, title: '意见反馈', demo: false, logged: false, busy: false, problem: '',
    mode: 'write', types: Feedback.types, category: 'issue', message: '',
    rows: [], next: 0, page: 1, unread: false, accepting: true, total: 0,
  },
  onLoad(options = {}) {
    this.showReplies = options.mine === '1'
    this.setData({ ui: U.layout(), demo: getApp().demo })
  },
  onShow() {
    const app = getApp()
    if (app.demo) return
    // 只有云同步授权的设备，进入「我的」时可能还在读取同一账号的状态。
    // 复用正在进行的查询，不因红点另存登录标识或开启同步。
    const linked = Feedback.ownerOf(app)
    if (this.showReplies && linked && !app.member.owner && !this.data.busy) {
      return this.run(async () => {
        await app.member.refresh({ owner: linked, share: true })
        if (this.closed || app.member.owner !== linked || Feedback.ownerOf(app) !== linked) return
        this.owner = linked
        this.showReplies = false
        this.cursors = [0]
        this.setData({ logged: true, mode: 'mine' })
        await this.load('mine')
      })
    }
    if (this.owner !== app.member.owner) {
      this.owner = app.member.owner
      this.attempt = null
      this.cursors = [0]
      this.setData({
        logged: !!this.owner, mode: 'write', message: '', category: 'issue',
        rows: [], next: 0, page: 1, unread: false, accepting: true, total: 0, problem: '',
      })
    }
    if (this.owner && this.showReplies) {
      this.showReplies = false
      this.setData({ mode: 'mine' })
    }
    if (this.owner) return this.refresh()
  },
  onUnload() { this.closed = true },
  async run(task) {
    if (this.closed || this.data.busy || this.data.demo) return
    this.setData({ busy: true, problem: '' })
    try { await task() }
    catch (e) {
      if (this.closed) return
      if (e.code === 'FEEDBACK_CLOSED') this.setData({ accepting: false })
      this.setData({ problem: e.message || '请稍后重试' })
    } finally {
      if (!this.closed) this.setData({ busy: false })
    }
  },
  // 只在用户主动连接时发起登录，不启用账本同步或读取账单。
  login() {
    const app = getApp()
    U.confirm('连接微信账号', '用微信账号保存反馈和查看回复。连接不会开启账本同步。', () => this.run(async () => {
      this.owner = await app.member.connect(app.accountOwner())
      if (this.closed) return
      this.setData({ logged: true, mode: this.showReplies ? 'mine' : this.data.mode })
      this.showReplies = false
      await this.load(this.data.mode)
    }), '连接')
  },
  current(owner) {
    return !this.closed && owner && owner === this.owner && owner === getApp().member.owner
  },
  async load(mode, cursors = [0]) {
    const owner = this.owner
    if (!this.current(owner)) return
    if (getApp().feedbackRead) await Feedback.afterRead(getApp(), owner)
    if (!this.current(owner)) return
    const result = await Feedback.list(getApp().member, cursors[cursors.length - 1])
    if (!this.current(owner)) return
    Feedback.setBadge(getApp(), owner, result.unread)
    this.cursors = cursors
    this.setData({ ...result, mode, page: cursors.length })
  },
  change(e) {
    const mode = e.currentTarget.dataset.mode
    if (this.data.busy || !['write', 'mine'].includes(mode)) return
    if (mode === 'write' || !this.data.logged) return this.setData({ mode, problem: '' })
    if (mode !== this.data.mode) this.setData({ mode, rows: [], next: 0, page: 1 })
    return this.refresh()
  },
  refresh() { return this.run(() => this.load(this.data.mode)) },
  turn(e) {
    const next = e.currentTarget.dataset.direction === 'next'
    if (next ? !this.data.next : this.cursors.length < 2) return
    const cursors = next ? this.cursors.concat(this.data.next) : this.cursors.slice(0, -1)
    return this.run(async () => {
      await this.load(this.data.mode, cursors)
      if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    })
  },
  openThread(e) {
    const id = Number(e.currentTarget.dataset.id)
    if (!this.data.busy && this.current(this.owner) && this.data.rows.some((r) => r.id === id))
      U.open('conversation', { id })
  },
  choose(e) {
    if (!this.data.busy) this.setData({ category: e.currentTarget.dataset.id })
  },
  input(e) { this.setData({ message: e.detail.value }) },
  submit() {
    return this.run(async () => {
      const owner = this.owner
      if (!this.current(owner)) return
      const { category, message } = this.data
      this.attempt = Feedback.draft(owner, category, message, this.attempt)
      const row = await getApp().member.call('POST', '/feedback', this.attempt.form)
      if (!this.current(owner)) return
      this.attempt = null
      // 提交已成功。即使下一次读取失败，也保留回执，避免提示用户再次提交。
      this.setData({ mode: 'mine', message: '', category: 'issue', rows: [Feedback.item(row)], total: this.data.total + 1, page: 1, next: 0 })
      U.toast('反馈已提交')
      await this.load('mine')
    })
  },
})
