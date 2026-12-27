const B = require('../../lib/book')
const U = require('../../lib/ui')
const X = require('../../lib/extras')
const Kitten = require('../../lib/kitten')
const Artwork = require('../../lib/artwork')
Page({
  ...U.basic(),
  data: { ui: {}, title: '小橘小屋', pet: { art: 'diary' }, draft: '', hdSrc: '', hdReady: false },
  onLoad() { this.setData({ ui: U.layout() }) },
  onShow() { this.refresh() },
  refresh() {
    const app = getApp(), b = app.book
    const pet = Kitten.view(app, wx)
    const amount = U.cash(b, pet.saved, true)
    const goal = U.cash(b, pet.goal, true)
    const hdSrc = Artwork.online(pet.art)
    this.setData({
      pet: { ...pet, goal, saved: amount }, hasGoal: !!pet.goal, hidden: b.hide,
      hdSrc, hdReady: !!hdSrc && hdSrc === this.data.hdSrc && this.data.hdReady,
    })
  },
  // 首屏直接显示本地图，高清图加载完成后再切换。快速切换装扮时忽略旧请求的回调。
  imageLoaded(e) {
    if (!this.data.hdReady && this.data.hdSrc && e.currentTarget.dataset.src === this.data.hdSrc) {
      this.setData({ hdReady: true })
    }
  },
  imageFailed(e) {
    if (e.currentTarget.dataset.src === this.data.hdSrc) this.setData({ hdSrc: '', hdReady: false })
  },
  choose(e) {
    const { id, key } = e.currentTarget.dataset, pet = this.data.pet
    if (key === 'theme' && id !== 'orange' && !pet.paid) return U.memberPrompt('主题皮肤')
    if (key === 'outfit') {
      const item = pet.closet.find((c) => c.id === id)
      if (!item.unlocked) {
        if (item.hint !== '会员') return U.toast(item.hint + '记账可解锁')
        return U.memberPrompt('专属装扮')
      }
    }
    try { Kitten.set(getApp(), wx, { [key]: id }); this.refresh() }
    catch (error) { U.toast('保存失败，请检查本机空间') }
  },
  editGoal() {
    if (!getApp().premiumBook()) return U.memberPrompt('储蓄目标')
    this.setData({ editing: true, draft: '' })
  },
  input(e) { this.setData({ draft: e.detail.value }) },
  goal(e) {
    if (e.currentTarget.dataset.action === 'cancel') return this.setData({ editing: false })
    if (!getApp().premiumBook()) return U.memberPrompt('储蓄目标')
    let value = 0
    if (e.currentTarget.dataset.action !== 'clear') {
      try { value = B.parse(this.data.draft) } catch (error) { return U.toast(error.message) }
      if (!value) return U.toast('请填写目标金额')
    }
    if (getApp().update((b) => { X.edit(b).goal = value })) {
      this.setData({ editing: false })
      this.refresh()
      U.toast('目标已更新')
    }
  },
})
