const B = require('./book')
function layout() {
  const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
  const bar = info.statusBarHeight || 20
  const cap = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : null
  const nav = cap && cap.height && cap.top >= bar ? (cap.top - bar) * 2 + cap.height : 44
  const safe = info.safeArea ? Math.max(0, info.screenHeight - info.safeArea.bottom) : 0
  const ratio = 750 / info.windowWidth
  const room = (info.windowHeight - bar - nav - safe) * ratio
  // Reserve space for the money input, note, options and keypad, then divide the
  // available category area into three rows. Extra categories scroll independently.
  const compact = room < 1280,
    short = room < 1130
  const categoryHeight = Math.max(0, Math.floor(room - (short ? 663 : compact ? 736 : 845)))
  const tile = Math.max(112, Math.min(183, Math.floor((categoryHeight - 16) / 3)))
  const iconSize = Math.min(123, tile - 46)
  return {
    bar,
    nav,
    safe,
    head: bar + nav,
    room,
    compact,
    short,
    categoryHeight,
    tile,
    iconSize,
    header: 'padding-top:' + bar + 'px;height:' + (bar + nav) + 'px;',
    content: 'padding-top:' + (bar + nav) + 'px;padding-bottom:' + (safe + 12) + 'px;',
  }
}
function open(page, query = {}) {
  const q = Object.keys(query)
    .filter((k) => query[k] !== '' && query[k] != null)
    .map((k) => k + '=' + encodeURIComponent(query[k]))
    .join('&')
  wx.navigateTo({ url: '/pages/' + page + '/index' + (q ? '?' + q : '') })
}
function back() {
  if (getCurrentPages().length > 1) wx.navigateBack({ delta: 1 })
  else wx.reLaunch({ url: '/pages/main/index' })
}
function toast(title) {
  wx.showToast({ title, icon: 'none', duration: 1700 })
}
function confirm(title, content, yes, button = '确定', danger = false) {
  wx.showModal({
    title,
    content,
    confirmText: button,
    confirmColor: danger ? '#bc331a' : '#98610b',
    success: (r) => {
      if (r.confirm) yes()
    },
  })
}
// 首页和使用帮助共用同一个确认流程，取消时不切换账本。
function confirmDemo(afterSwitch) {
  const app = getApp()
  const change = () => {
    app.toggleDemo()
    afterSwitch()
  }
  if (app.demo)
    confirm('退出示例账本？', '示例里的变更不会保存，退出后返回你的本地账本。', change, '退出')
  else
    confirm(
      '体验示例账本',
      '使用独立的 12 月示例数据，操作不会影响本地账本。可从页面上方或「我的」退出。',
      change,
      '进入',
    )
}
function memberPrompt(feature = '此功能') {
  confirm(feature + '需要会员', '可在会员中心查看权益和试用资格。', () => open('vip'), '查看权益')
}
function basic() {
  return {
    back,
    navigate(e) { open(e.currentTarget.dataset.page) },
    repeatRecord(e) {
      const id = e.currentTarget.dataset.id
      wx.showActionSheet({
        itemList: ['再记一笔', '存为快捷模板', '设为周期账单'],
        success: ({ tapIndex }) => {
          if (tapIndex === 0) open('record', { copy: id })
          else open('routines', { from: id, key: tapIndex === 1 ? 'templates' : 'rules' })
        },
      })
    },
    onResize() {
      this.setData({ ui: layout() })
    },
  }
}
function monthData(month) {
  return { month, mt: B.monthText(month) }
}
function cash(b, n, trim = false) {
  return b.hide ? '••••' : B.money(n, trim)
}
module.exports = { confirmDemo, memberPrompt, layout, open, back, toast, confirm, basic, monthData, cash }
