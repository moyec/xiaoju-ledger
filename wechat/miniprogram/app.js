const B = require('./lib/book')
const WalletIcons = require('./lib/wallet-icons')
const Spaces = require('./lib/spaces')
const Entry = require('./lib/entry-settings')
const R = require('./lib/routines')
const createStorage = require('./lib/storage')
const example = require('./lib/example')
const endpoint = require('./lib/config')
const createApi = require('./lib/api')
const { Member } = require('./lib/member')
const { Profile } = require('./lib/profile')
const LedgerSync = require('./lib/sync')
App({
  onLaunch() {
    const base = endpoint(wx)
    this.base = base
    this.space = null
    this.storage = this.mainStorage = createStorage(wx, base)
    this.demo = false
    this.tab = 'ledger'
    this.month = B.date().slice(0, 7)
    this.loadLocal()
    this.api = createApi(wx, base)
    this.member = new Member(this.api, wx)
    this.profile = new Profile(this, wx)
    this.sync = new LedgerSync(this, this.api)
    if (wx.onNetworkStatusChange) {
      wx.onNetworkStatusChange(({ isConnected }) => {
        if (!isConnected) return
        if (this.space && !this.background) Spaces.checkAccess(this)
        this.sync.run()
      })
    }
  },
  onHide() {
    this.background = true
    clearTimeout(this.spaceTimer)
  },
  onShow() {
    this.background = false
    this.watchSpace()
    if (this.space) Spaces.checkAccess(this)
    if (this.sync) {
      this.postDue()
      this.sync.run()
    }
    if (this.member && this.member.owner && !this.demo) {
      this.member.refresh({ share: true }).then(async () => {
        if (this.space) await Spaces.list(this)
        this.notifySync(true)
      }).catch(() => {})
    }
  },
  hasVip() {
    return this.demo || this.member.active()
  },
  // 前台停留在详情或编辑页时也能收到权限变更。后台、示例和日常账本都不轮询。
  watchSpace() {
    clearTimeout(this.spaceTimer)
    if (!this.space || this.demo || this.background) return
    const origin = this.sync
    this.spaceTimer = setTimeout(async () => {
      if (origin !== this.sync || this.background) return
      await Spaces.checkAccess(this)
      if (origin === this.sync) this.watchSpace()
    }, 15000)
  },
  // 清空旧页面栈，避免从详情或表单返回共享数据。本机日常账本使用独立存储，保持原样。
  closeRevokedSpace(id, notice = '账本已删除或访问权限已变更，已返回日常账本', manage = false) {
    if (this.demo || !this.space || this.space.id !== id) return
    clearTimeout(this.spaceTimer)
    this.sync.pause()
    Entry.clearSpace(this)
    try { this.storage.discardSyncedSpace() } catch (e) { /* 缓存清理失败也必须关闭原页面 */ }
    this.space = null
    this.storage = this.mainStorage
    this.undoId = ''
    this.tab = 'ledger'
    this.month = this.today().slice(0, 7)
    this.loadLocal()
    this.sync = new LedgerSync(this, this.api)
    wx.reLaunch({
      url: manage ? '/pages/books/index' : '/pages/main/index',
      success: () => wx.showToast({ title: notice, icon: 'none', duration: 2400 }),
    })
  },
  async disconnectAccount() {
    B.check(!this.demo && !this.sync.busy && !this.deletingSpace, '请先等待本次同步完成')
    if (this.space) Spaces.main(this)
    const cloud = this.mainStorage.metadata().cloud
    if (cloud) this.mainStorage.setCloud(null)
    this.sync.pause()
    this.feedbackRead = this.feedbackBadge = null
    this.member.forget()
    this.profile.reset()
    this.mainTitle = ''
    await this.api.logout()
  },
  accountOwner() {
    const cloud = !this.blocked && this.storage.metadata().cloud
    return cloud && cloud.accountId || this.member.owner || ''
  },
  premiumBook() {
    return this.demo || (this.space ? this.space.premium && Spaces.writable(this) : this.hasVip())
  },
  postDue() {
    if (!this.book || this.blocked || !Spaces.writable(this) || !this.canReplaceBook()) return
    const today = this.today(), paid = this.premiumBook()
    if (R.due(this.book, today, paid).some((r) => r.auto)) {
      if (this.update((book) => R.auto(book, today, paid))) this.notifySync(true)
    }
  },
  currentPage() {
    const stack = getCurrentPages()
    return stack[stack.length - 1]
  },
  canReplaceBook() {
    const page = this.currentPage()
    return !page || typeof page.onSyncChange === 'function'
  },
  notifySync(replaced = false) {
    const page = this.currentPage()
    if (page && page.onSyncChange) page.onSyncChange(replaced)
  },
  loadLocal() {
    try {
      this.book = this.storage.load()
      this.blocked = false
    } catch (e) {
      this.blocked = true
      this.book = B.empty()
      wx.showModal({
        title: '本地账本读取失败',
        content: '已暂停写入，以免覆盖原始记录。请重试，或在「我的」中从备份恢复。',
        showCancel: false,
      })
    }
  },
  today() {
    return this.demo ? '2026-12-16' : B.date()
  },
  time() {
    return this.demo ? '12:30' : B.now()
  },
  toggleDemo() {
    this.sync.pause()
    this.undoId = ''
    this.demoRecent = []
    this.demoEntry = null
    this.feedbackRead = this.feedbackBadge = null
    this.demoDaily = null
    this.demoLook = null
    this.profile.reset()
    this.demo = !this.demo
    this.watchSpace()
    if (this.demo) this.book = example()
    else this.loadLocal()
    this.month = this.today().slice(0, 7)
    this.tab = 'ledger'
    if (!this.demo) this.sync.run()
  },
  update(change, options = {}) {
    try {
      const restore = options.restore
      B.check(Spaces.writable(this), '当前账本只读，已有数据仍可查看和导出')
      if (!this.demo && this.blocked && !restore) throw Error('账本暂时只读，请先恢复备份')
      if (restore && this.demo) throw Error('请先退出示例账本')
      const next = restore ? WalletIcons.keepDefaults(this.book, change) : JSON.parse(JSON.stringify(this.book))
      if (!restore) change(next)
      if (this.demo) {
        B.validate(next)
        this.demoRecent = createStorage.updateRecent(this.demoRecent, next, options.removed, options.remap)
      } else {
        this.storage.save(next, this.blocked ? null : undefined, {
          keepLocal: restore && !this.blocked ? 'import' : '',
          removed: options.removed, remap: options.remap,
        })
      }
      this.book = next
      this.undoId = options.removed ? options.removed.record.id : ''
      if (!this.demo) {
        this.blocked = false
        this.sync.changed()
      }
      return true
    } catch (e) {
      wx.showModal({ title: '未保存', content: e.message || '请核对数据后再试', showCancel: false })
      return false
    }
  },
})
