// 资产账户与支付方式共用钱包 ID。分类、支付方式和资产页使用相同的迁移与二次确认。
const Manage = require('./manage')
const WalletIcons = require('./wallet-icons')
const Recovery = require('./recovery')
const U = require('./ui')

function initial() {
  return { editing: '', original: '', fixed: false, deleting: false, targets: [], target: '', uses: '' }
}

const actions = {
  remove() {
    const app = getApp(), { payment, editing, label, fixed } = this.data
    if (fixed || !editing || this.data.deleting) return
    let impact
    try { impact = Manage.removal(app.book, payment, editing, Recovery.recent(app)) }
    catch (e) { return U.toast(e.message) }
    this.removalBook = app.book
    if (!impact.uses.length) return this.confirmDelete()
    this.setData({
      title: '删除' + label, deleting: true, target: '', uses: impact.uses.join('、'),
      targets: payment ? WalletIcons.displayList(app.book, impact.targets) : impact.targets,
    })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  chooseTarget(e) {
    this.setData({ target: e.currentTarget.dataset.id })
  },
  confirmDelete() {
    const app = getApp(), originalBook = app.book
    const { editing, payment, target, targets, deleting, label, original } = this.data
    const to = targets.find((item) => item.id === target)
    if (!editing || this.removalBook !== originalBook) return U.toast('账本已变化，请重新确认')
    if (deleting && !to) return U.toast(payment ? '请先选择接收账户' : '请先选择替代分类')
    const message = (to ? '「' + original + '」的关联数据会转到「' + to.name + '」，原账单不会被删除。' :
      '确认删除「' + original + '」？删除后无法撤销。') +
      (payment ? '对应的支付方式和资产账户会一并删除。' : '')
    U.confirm(to ? '迁移并删除' + label + '？' : '删除' + label + '？', message, () => {
      if (originalBook !== app.book || editing !== this.data.editing || target !== this.data.target || deleting !== this.data.deleting) {
        return U.toast('账本已变化，请重新确认')
      }
      const change = (book) => Manage.remove(book, payment, editing, target, Recovery.recent(app))
      if (app.update(change, { remap: { id: editing, payment, target } })) {
        this.removalBook = null
        this.afterRemoval()
        wx.pageScrollTo({ scrollTop: 0, duration: 0 })
        U.toast(to ? '已迁移并删除' : '已删除')
      }
    }, to ? '迁移删除' : '删除', true)
  },
}
module.exports = { initial, actions }
