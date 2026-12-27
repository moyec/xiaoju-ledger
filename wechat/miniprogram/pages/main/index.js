const B = require('../../lib/book')
const U = require('../../lib/ui')
const X = require('../../lib/extras')
const Kitten = require('../../lib/kitten')
const Profile = require('../../lib/profile')
const Identity = require('../../lib/identity')
const Spaces = require('../../lib/spaces')
const Reminder = require('../../lib/reminders')
const R = require('../../lib/routines')
const S = require('../../lib/summary')
const Recovery = require('../../lib/recovery')
const Feedback = require('../../lib/feedback')
const tabs = [
  ['ledger', '明细'],
  ['chart', '统计'],
  ['plus', '记一笔'],
  ['budget', '预算'],
  ['user', '我的'],
].map(([id, label]) => ({ id, label, icon: id === 'budget' ? 'calendar' : id }))
const menus = [
  [
    ['book', '我的账本'],
    ['pencil', '快捷与周期记账'],
    ['pay', '资产账户', 'wallet'],
    ['trend', '收支报告'],
    ['bell', '记账提醒'],
    ['fish', '小橘小屋'],
  ],
  [
    ['grid', '分类管理'],
    ['wallet', '支付方式'],
  ],
  [
    ['dates', '记账日历'],
    ['phone', '云端同步'],
    ['privacy', '金额隐藏', 'eye'],
    ['export', '导出账单'],
    ['folder', '备份与恢复'],
    ['erase', '最近删除'],
  ],
  [
    ['help', '使用帮助'],
    ['receipt', '意见反馈'],
    ['about', '关于小橘记一笔', 'logo'],
  ],
].map((g, i) => ({ id: i, items: g.map(([icon, label, art]) => ({ icon, label, art: art || icon })) }))
Page({
  ...U.basic(),
  ...Recovery.undoBar(),
  data: {
    tabs,
    menus,
    feedbackUnread: false,
    tab: 'ledger',
    // 首屏早于 onShow 刷新装扮，先使用包内的默认小橘。
    outfit: 'diary', avatar: 'diary', nickname: '', number: '', linked: false, profileError: false,
    vip: false, vipUntil: '', vipPaused: false,
    kind: 'out',
    groups: [],
    ui: {},
    budget: { rows: [], hints: [] },
    stats: { list: [] },
  },
  onLoad() {
    this.setData({ ui: U.layout() })
  },
  onShow() {
    this.visible = true
    getApp().postDue()
    this.refresh()
    this.fetchProfile()
    this.showUndo()
    this.checkReplies()
    this.scheduleNotice()
    if (getApp().sync.deferred) getApp().sync.run()
  },
  // 仅在首页可见、且有已授权账号时查询。切页、切账号与旧请求回包不会串用红点。
  async checkReplies() {
    if (!this.visible) return
    const app = getApp(), owner = Feedback.ownerOf(app)
    clearTimeout(this.replyTimer)
    const cached = Feedback.badge(app)
    const active = !!(cached && cached.unread)
    if (active !== this.data.feedbackUnread) this.setData({ feedbackUnread: active })
    if (!owner) {
      this.replyRequest = null
      app.feedbackBadge = null
      return
    }
    this.replyTimer = setTimeout(() => this.checkReplies(), 60000)
    if (!app.feedbackRead && cached && Date.now() - cached.at < 15000) return
    if (this.replyRequest && this.replyRequest.owner === owner) return
    const request = this.replyRequest = { owner }
    const current = () => this.visible && request === this.replyRequest && owner === Feedback.ownerOf(app)
    try {
      await Feedback.afterRead(app, owner)
      if (!current()) return
      const page = await app.api.call(owner, 'GET', '/feedback?recent=true')
      if (!current()) return
      const unread = Feedback.unread(page)
      Feedback.setBadge(app, owner, unread)
      this.setData({ feedbackUnread: unread })
    } catch (error) {
      if (current() && error.code === 'ACCOUNT_MISMATCH') {
        app.feedbackBadge = null
        this.setData({ feedbackUnread: false })
      }
      // 断网时保留同一账号上次已确认的状态，不打断本机记账。
    } finally {
      if (this.replyRequest === request) this.replyRequest = null
    }
  },
  scheduleNotice() {
    clearTimeout(this.noticeTimer)
    const app = getApp()
    if (app.demo) return
    const pref = Reminder.read(wx), now = new Date()
    const [h, m] = pref.time.split(':').map(Number)
    const alarm = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m)
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    this.noticeTimer = setTimeout(() => {
      app.postDue()
      this.refresh()
      this.scheduleNotice()
    }, (pref.enabled && alarm > now ? alarm : midnight) - now + 150)
  },
  onHide() {
    this.visible = false
    this.replyRequest = null
    clearTimeout(this.replyTimer)
    this.profileRequest = null
    Identity.hide(this)
    clearTimeout(this.noticeTimer)
    this.dismissUndo()
  },
  onUnload() { this.onHide() },
  dismissDaily() {
    const app = getApp()
    if (app.demo) app.demoDaily = { ...app.demoDaily, dismissed: app.today() }
    else Reminder.save(wx, { ...Reminder.read(wx), dismissed: app.today() })
    this.setData({ dailyTip: false })
  },
  onSyncChange(replaced) {
    if (replaced) this.refresh()
    else this.setData({ syncLabel: getApp().sync.view().label, readonly: !Spaces.writable(getApp()) })
  },
  refresh() {
    const app = getApp(),
      b = app.book,
      m = app.month,
      rows = B.inMonth(b, m)
    const a = B.aggregate(rows),
      today = app.today()
    const pet = Kitten.view(app, wx)
    const info = {
      outfit: pet.art,
      theme: pet.theme,
      ...U.monthData(m),
      demo: app.demo,
      bookTitle: Spaces.current(app),
      readonly: !Spaces.writable(app),
      syncLabel: app.sync.view().label,
      tab: app.tab,
      hide: b.hide,
      empty: !b.records.length,
      out: U.cash(b, a.out),
      income: U.cash(b, a.in),
      net: U.cash(b, a.net),
      blocked: !app.demo && app.blocked,
      budget: S.budgetView(b, m, a, today),
      quick: X.get(b).templates.slice(0, 2).map((r) => ({ id: r.id, title: r.title, amount: U.cash(b, r.value, true) })),
      dailyTip: !!Reminder.visible(app.demo ? app.demoDaily || {} : Reminder.read(wx), b, today, app.time()),
      due: R.due(b, today, app.premiumBook()).filter((r) => !r.auto).length,
      count: rows.length,
      days: a.days,
      categoryCount: b.categories.filter((c) => c.kind === 'out' && a.byCat[c.id]).length,
    }
    this.rows = rows
    this.limit = 40
    if (app.tab === 'ledger')
      Object.assign(info, {
        groups: B.describe(b, rows.slice(0, this.limit), today),
        more: rows.length > this.limit,
      })
    if (app.tab === 'user') Object.assign(info, this.profileInfo(pet.art))
    if (app.tab === 'chart') info.stats = S.statistics(b, m, this.data.kind, a, today)
    this.setData(info)
  },
  onReachBottom() {
    if (this.data.tab !== 'ledger' || !this.data.more) return
    this.limit += 40
    this.setData({
      groups: B.describe(getApp().book, this.rows.slice(0, this.limit), getApp().today()),
      more: this.rows.length > this.limit,
    })
  },
  switchTab(e) {
    const id = e.currentTarget.dataset.id
    if (id === 'plus') return this.add()
    this.select(id)
  },
  select(id) {
    getApp().tab = id
    this.refresh()
    this.fetchProfile()
    this.checkReplies()
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  monthChanged(e) {
    getApp().month = e.detail.value
    this.select(getApp().tab)
  },
  add() {
    if (!Spaces.writable(getApp())) return U.toast('当前账本只读，可切回日常账本')
    U.open('record', {
      month: this.data.tab === 'user' ? '' : getApp().month,
      kind: this.data.tab === 'chart' ? this.data.kind : 'out',
    })
  },
  routines(e) {
    U.open('routines', { key: e.currentTarget.dataset.key || 'templates' })
  },
  quickEntry(e) {
    U.open('record', { template: e.currentTarget.dataset.id, month: getApp().month })
  },
  toggleHide() {
    getApp().update((b) => {
      b.hide = !b.hide
    })
    this.refresh()
  },
  demo() {
    U.confirmDemo(() => {
      this.setData({ kind: 'out' })
      this.select('ledger')
    })
  },
  retry() {
    getApp().loadLocal()
    getApp().sync.run()
    this.refresh()
  },
  openRecovery() {
    U.open('files', { mode: 'folder' })
  },
  openSync() {
    U.open('sync')
  },
  toBudget() {
    this.select('budget')
  },
  limits() {
    U.open('limits')
  },
  search() {
    U.open('find')
  },
  calendar() {
    U.open('find', { calendar: 1 })
  },
  detail(e) {
    U.open('detail', { id: e.currentTarget.dataset.id })
  },
  setKind(e) {
    this.setData({ kind: e.currentTarget.dataset.kind })
    this.refresh()
  },
  byCat(e) {
    U.open('find', {
      kind: this.data.tab === 'budget' ? 'out' : this.data.kind,
      cat: e.currentTarget.dataset.id,
    })
  },
  byDay(e) {
    U.open('find', { kind: this.data.kind, date: e.currentTarget.dataset.date, calendar: 1 })
  },
  profileInfo(art) {
    const { nickname, avatar, number, linked } = getApp().profile.view(art)
    return { nickname, avatar, number, linked, ...Identity.view(getApp()) }
  },
  // 只有已连接用户进入「我的」才取个人资料，纯本地记账不会被动触发登录。
  async fetchProfile() {
    const app = getApp()
    this.profileRequest = null
    if (app.tab !== 'user') return Identity.hide(this)
    Identity.show(this)
    if (!this.data.linked) return
    const request = this.profileRequest = {}
    this.setData({ profileError: false })
    try {
      await app.profile.load()
      if (this.profileRequest === request) this.setData(this.profileInfo(this.data.outfit))
    } catch (error) {
      if (this.profileRequest === request) this.setData({ ...this.profileInfo(this.data.outfit), profileError: true })
    }
  },
  copyNumber() { Profile.copy(this.data.number) },
  openProfile() { U.open('profile') },
  connect() { this.openProfile() },
  vipCenter() {
    U.open('vip')
  },
  menu(e) {
    const key = e.currentTarget.dataset.key
    if (key === 'receipt' && this.data.feedbackUnread) return U.open('feedback', { mine: 1 })
    const routes = {
      book: 'books', pencil: 'routines', pay: 'assets', trend: 'report',
      bell: 'reminder', fish: 'kitten', help: 'help', receipt: 'feedback', about: 'about',
    }
    if (routes[key]) return U.open(routes[key])
    if (key === 'erase') return U.open('recent')
    if (key === 'phone') return U.open('sync')
    if (key === 'privacy') return this.toggleHide()
    if (key === 'dates') return this.calendar()
    if (key === 'grid' || key === 'wallet') return U.open('manage', { mode: key })
    if (key === 'folder' || key === 'export') return U.open('files', { mode: key })
  },
})
