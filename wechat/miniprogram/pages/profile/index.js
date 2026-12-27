const U = require('../../lib/ui')
const P = require('../../lib/profile')
const Kitten = require('../../lib/kitten')
const Identity = require('../../lib/identity')

Page({
  ...U.basic(),
  data: {
    ui: {}, title: '个人信息', avatars: P.avatars, avatar: 'diary', nickname: '', number: '',
    editingProfile: true, vip: false, vipUntil: '', vipPaused: false, focusNickname: false,
    linked: false, demo: false, busy: false, error: '', conflict: false, hasLocal: false,
  },
  onLoad() {
    const app = getApp()
    this.owner = app.profile.owner()
    this.setData({ ui: U.layout(), demo: app.demo })
    this.apply(app.profile.view(Kitten.view(app, wx).art))
    if (this.data.linked) this.reload()
  },
  onHide() {
    Identity.hide(this)
    this.wasHidden = true
  },
  onShow() {
    Identity.show(this)
    // 从后台返回可看到其他设备的更新。保留未提交草稿的原版本，避免覆盖另一端修改。
    if (this.wasHidden && this.data.linked && !this.data.conflict && !this.changed()) this.reload()
    this.wasHidden = false
  },
  onUnload() { this.closed = true; Identity.hide(this) },
  openProfile(e) {
    if (this.data.busy) return
    if (e.currentTarget.dataset.field === 'avatar') {
      wx.pageScrollTo({ selector: '.avatar-card', offsetTop: -this.data.ui.head - 8, duration: 180 })
    } else this.setData({ focusNickname: true })
  },
  blurNickname() { this.setData({ focusNickname: false }) },
  apply(value) {
    this.original = value
    this.setData({
      nickname: value.nickname, avatar: value.avatar, number: value.number, linked: value.linked,
      hasLocal: value.linked && value.revision === 0 && !!getApp().profile.local(),
      conflict: false, error: '',
    })
  },
  changed() {
    return this.data.nickname.trim() !== this.original.nickname || this.data.avatar !== this.original.avatar
  },
  back() {
    if (this.data.busy) return U.toast('请稍候')
    if (!this.changed()) return U.back()
    U.confirm('放弃本次修改？', '昵称和头像还没有保存。', U.back, '放弃', true)
  },
  input(e) { if (!this.data.busy) this.setData({ nickname: e.detail.value }) },
  choose(e) {
    const id = e.currentTarget.dataset.id
    if (!this.data.busy && P.avatars.some((a) => a.id === id)) this.setData({ avatar: id })
  },
  copyNumber() { P.copy(this.data.number) },
  useLocal() {
    const local = getApp().profile.local()
    if (!this.data.busy && this.data.hasLocal && local) this.setData({ ...local, hasLocal: false })
  },
  connect() {
    if (this.data.busy || this.data.linked || this.data.demo) return
    U.confirm('连接微信账号？', '连接后可查看用户编号，昵称和头像可在其他设备使用。账单同步仍由你单独开启。', () => this.reload(true), '连接')
  },
  accountChanged() {
    Identity.hide(this)
    this.setData({ vip: false, vipUntil: '', vipPaused: false })
    this.apply(getApp().profile.view())
    this.setData({ error: '微信账号已变化，请切回原账号，或到会员中心断开原账号。' })
  },
  async reload(connect = false) {
    if (this.data.busy) return
    const app = getApp()
    // 点击事件的参数是事件对象。仅在用户确认连接后发起首次微信登录。
    if (connect !== true && !this.data.linked) return
    const draft = this.changed() ? { nickname: this.data.nickname, avatar: this.data.avatar } : null
    this.setData({ busy: true, error: '' })
    try {
      if (connect === true) {
        await app.member.connect(app.accountOwner())
        if (this.closed) return
        this.owner = app.profile.owner()
        this.setData({ linked: true, number: '' })
        Identity.show(this)
      }
      const current = await app.profile.load()
      if (this.closed || this.owner !== app.profile.owner()) return
      this.apply(current)
      if (draft) this.setData(draft)
    } catch (error) {
      if (this.closed) return
      if (error.code === 'ACCOUNT_MISMATCH') return this.accountChanged()
      if (this.data.linked) this.setData({ error: error.status === 404 ? '请先升级服务端到 1.5.1' : error.message || '读取失败，请重试' })
      else U.toast(error.message || '微信连接失败')
    } finally {
      if (!this.closed) this.setData({ busy: false })
    }
  },
  async save() {
    const d = this.data
    if (d.busy) return
    if (d.conflict) return this.resolve()
    if (d.error) return this.reload()
    this.setData({ busy: true })
    try {
      const updated = await getApp().profile.save(this.owner, this.original.revision, d.nickname, d.avatar)
      if (this.closed) return
      this.apply(updated)
      U.back()
      U.toast(d.demo ? '已更新示例资料' : d.linked ? '个人信息已同步' : '已保存在本机')
    } catch (error) {
      if (this.closed) return
      if (error.code === 'ACCOUNT_MISMATCH') return this.accountChanged()
      if (error.code === 'PROFILE_CHANGED') this.setData({ conflict: true })
      else U.toast(error.message || '保存失败，请重试')
    } finally {
      if (!this.closed) this.setData({ busy: false })
    }
  },
  // 保留输入，先展示最新资料，再由用户决定采用哪一份。
  async resolve() {
    if (this.data.busy || !this.data.conflict) return
    const draft = { nickname: this.data.nickname, avatar: this.data.avatar }
    await this.reload()
    if (this.closed || this.data.error || this.data.conflict) return
    const latest = this.original
    const art = P.avatars.find((v) => v.id === latest.avatar)
    wx.showModal({
      title: '其他设备已修改',
      content: '最新昵称为「' + latest.nickname + '」，头像为「' + art.name + '」。可以使用最新资料，或保留本次修改后再保存。',
      cancelText: '保留草稿', confirmText: '用最新的', confirmColor: '#97570d',
      success: ({ confirm }) => { if (!this.closed) this.setData(confirm ? { nickname: latest.nickname, avatar: latest.avatar } : draft) },
    })
  },
})
