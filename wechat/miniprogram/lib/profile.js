const B = require('./book')

// 只使用代码包里的头像。衣橱仍控制记账首页的装扮，个人头像单独选择。
const avatars = [
  ['diary', '记账小橘'], ['logo', '小橘同学'], ['pig', '存钱能手'], ['agent', '认真营业'],
  ['fish', '薄荷小鱼'], ['flower', '樱花手账'], ['sleep', '晚安星星'], ['crown', '金色皇冠'],
].map(([id, name]) => ({ id, name }))
const localKey = 'orange.profile.local.v1'
const validAvatar = (id) => avatars.some((a) => a.id === id)
function validate(nickname, avatar) {
  const name = typeof nickname === 'string' ? nickname.trim() : ''
  B.check(name && name.length <= 12 && !/[\u0000-\u001f\u007f-\u009f]/.test(name) &&
    !/^[\s\u200b-\u200f\u202a-\u202e\u2060-\u206f]+$/.test(name), '请输入 1 到 12 个字的昵称')
  B.check(validAvatar(avatar), '请选择内置小橘头像')
  return { nickname: name, avatar }
}
function checked(data) {
  B.check(data && typeof data.userNo === 'string' && /^[1-9]\d{0,19}$/.test(data.userNo) &&
    Number.isSafeInteger(data.revision) && data.revision >= 0, '个人信息暂时无法读取')
  return { ...validate(data.nickname, data.avatar), number: 'XJ' + data.userNo, revision: data.revision }
}
function copy(number) {
  if (!/^XJ[1-9]\d{0,19}$/.test(number)) return
  wx.setClipboardData({ data: number, fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) })
}

// 资料与账本独立。账号仅用来核对请求归属，不进页面、剪贴板或账本备份。
class Profile {
  constructor(app, storage) {
    this.app = app
    this.storage = storage
    this.reset()
  }

  reset() {
    this.remote = null
    this.demo = null
    this.pending = null
    this.session = {}
  }

  owner() {
    if (this.app.demo) return 'demo'
    return this.app.accountOwner()
  }

  local() {
    try {
      const value = this.storage.getStorageSync(localKey)
      if (value) return validate(value.nickname, value.avatar)
    } catch (e) { /* 损坏的本机资料不影响账本和账号资料。 */ }
    return null
  }

  // 网络资料仅在当前进程保留。换账号或进入示例账本均不能沿用上一个人的资料。
  view(fallback = 'diary') {
    const owner = this.owner(), linked = !!owner && owner !== 'demo'
    const value = linked ? (this.remote && this.remote.owner === owner && this.remote.data) :
      (this.app.demo ? this.demo : this.local())
    return {
      linked, number: value && value.number || '', revision: value ? value.revision || 0 : null,
      nickname: value && value.nickname || (!linked && !this.app.space && this.app.book.name) || '小橘同学',
      avatar: value && value.avatar || (validAvatar(fallback) ? fallback : 'diary'),
    }
  }

  check(owner, session) {
    B.check(this.session === session && owner === this.owner(), '账号已切换，请重新打开个人信息')
  }

  // 换微信号时清空旧资料，同时作废途中的响应。普通断网保留本次会话已读到的资料。
  async request(owner, session, edit) {
    let response
    try {
      response = await this.app.api.call(owner, edit ? 'PUT' : 'GET', '/profile', edit)
    } catch (error) {
      if (error.code === 'ACCOUNT_MISMATCH' && session === this.session && owner === this.owner()) this.reset()
      throw error
    }
    this.check(owner, session)
    const data = checked(response)
    if (edit) B.check(data.revision === edit.revision + 1, '资料版本已变化，请重新读取')
    // 比保存更晚到达的旧查询，不能把已提交的头像和昵称还原。
    if (!this.remote || this.remote.owner !== owner || data.revision >= this.remote.data.revision) {
      this.remote = { owner, data }
    }
    return this.view()
  }

  async load() {
    const owner = this.owner()
    if (!owner || this.app.demo) return this.view()
    if (this.pending && this.pending.owner === owner) return this.pending.promise
    const pending = { owner }
    this.pending = pending
    pending.promise = this.request(owner, this.session).finally(() => {
      if (this.pending === pending) this.pending = null
    })
    return pending.promise
  }

  async save(owner, revision, nickname, avatar) {
    const session = this.session
    this.check(owner, session)
    const next = validate(nickname, avatar)
    if (this.app.demo) this.demo = next
    else if (!owner) {
      try { this.storage.setStorageSync(localKey, next) }
      catch (error) { throw Error('本机空间不足，请清理后再试') }
    } else {
      B.check(Number.isSafeInteger(revision) && revision >= 0, '请先读取个人信息')
      return this.request(owner, session, { ...next, revision })
    }
    return this.view()
  }
}
module.exports = { Profile, avatars, copy, validate }
