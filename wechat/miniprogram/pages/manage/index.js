const B = require('../../lib/book')
const U = require('../../lib/ui')
const Manage = require('../../lib/manage')
const WalletIcons = require('../../lib/wallet-icons')
const Removal = require('../../lib/removal')
const Prefs = require('../../lib/entry-settings')

function top() {
  wx.pageScrollTo({ scrollTop: 0, duration: 0 })
}

Page({
  ...U.basic(),
  ...Removal.actions,
  data: {
    ui: {}, items: [], kind: 'out', icons: B.icons, walletIcons: WalletIcons.choices, icon: 'other',
    name: '', ...Removal.initial(),
  },
  onLoad(o) {
    const payment = o.mode === 'wallet'
    this.setData({
      payment, label: payment ? '支付方式' : '分类', title: payment ? '支付方式' : '分类管理',
      icon: payment ? 'purse' : 'other', ui: U.layout(),
    })
    this.refresh()
  },
  refresh() {
    const app = getApp(), b = app.book, { payment, kind } = this.data
    const prefs = Prefs.settings(app)
    if (payment) {
      const items = WalletIcons.displayList(b)
      this.setData({ items, ...Prefs.walletOptions(items, prefs) })
      return
    }
    const items = b.categories.filter((c) => c.kind === kind).map((c) => ({ ...c, pinned: prefs.pins.includes(c.id) }))
    const first = Prefs.order(items, prefs.pins).find((x) => x.enabled).id
    this.setData({ items, first, pinned: prefs.pins.includes(this.data.editing) })
  },
  preference(e) {
    if (!Prefs.setWallet(getApp(), Number(e.detail.value))) return U.toast('偏好未保存，请检查本机存储空间')
    this.refresh()
    U.toast('已更新本机支付偏好')
  },
  hold(e) { if (!this.data.payment) this.pin(e) },
  pin(e) {
    try {
      const current = e.currentTarget.dataset.id || this.data.editing
      const pinned = Prefs.togglePin(getApp(), current)
      this.refresh()
      U.toast(pinned ? '已在记账页置顶' : '已取消置顶')
    } catch (err) { U.toast(err.message) }
  },
  reset() {
    const { payment } = this.data
    this.setData({
      title: payment ? '支付方式' : '分类管理', name: '', ...Removal.initial(),
      icon: payment ? 'purse' : 'other',
    })
    this.refresh()
  },
  back() {
    if (this.data.deleting) {
      this.setData({ title: '编辑' + this.data.label, deleting: false, target: '' })
    } else if (this.data.editing) this.reset()
    else return U.back()
    top()
  },
  switchType(e) {
    this.setData({ kind: e.currentTarget.dataset.kind, name: '', icon: 'other' })
    this.refresh()
  },
  choose(e) { this.setData({ icon: e.currentTarget.dataset.icon }) },
  input(e) { this.setData({ name: e.detail.value }) },
  modify(change) {
    const payment = this.data.payment
    if (getApp().update((b) => change(payment ? b.wallets : b.categories))) this.refresh()
  },
  changeStatus(e) {
    const id = e.currentTarget.dataset.id
    this.modify((list) => {
      const item = list.find((x) => x.id === id)
      B.check(item, '当前项目已变更，请重新打开')
      item.enabled = !item.enabled
    })
  },
  move(e) {
    const { index, dir } = e.currentTarget.dataset
    const here = this.data.items[index], other = this.data.items[Number(index) + Number(dir)]
    if (!here || !other) return
    this.modify((list) => {
      const i = list.findIndex((x) => x.id === here.id), j = list.findIndex((x) => x.id === other.id)
      B.check(i >= 0 && j >= 0, '当前项目已变更，请重新打开')
      const swap = list[i]
      list[i] = list[j]
      list[j] = swap
    })
  },
  edit(e) {
    const id = e.currentTarget.dataset.id, d = this.data
    const item = d.items.find((x) => x.id === id)
    if (!item) return
    this.setData({
      title: '编辑' + d.label, editing: id, name: item.name, original: item.name, icon: item.icon,
      fixed: Manage.fixed(d.payment, id), pinned: !!item.pinned,
    })
    top()
  },
  save() {
    const d = this.data, editing = !!d.editing
    if (!d.name.trim()) return U.toast('请输入名称')
    if (d.items.some((v) => v.name === d.name.trim() && v.id !== d.editing)) {
      return U.toast('名称已存在，请检查停用项')
    }
    if (getApp().update((book) => Manage.save(book, d))) {
      this.reset()
      U.toast(editing ? '修改已保存' : '已添加')
    }
  },
  afterRemoval() { this.reset() },
})
