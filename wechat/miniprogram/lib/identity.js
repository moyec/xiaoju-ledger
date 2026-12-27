const B = require('./book')

// 资料卡只展示当前微信账号本人的权益。示例、家庭账本提供的功能不等同于开通 VIP。
function view(app) {
  const member = app.member
  const owner = !app.demo && app.accountOwner()
  const status = owner && owner === member.owner && member.status
  const vip = !!status && member.active()
  return {
    vip,
    vipUntil: vip ? B.date(new Date(status.expiresAt)).replace(/-/g, '.') : '',
    vipPaused: !!(status && status.paused),
  }
}

function hide(page) {
  clearTimeout(page.expiryTimer)
  page.identityVisit = null
}

// 只更新会员展示字段，不刷新编辑表单，避免异步回包覆盖未保存的昵称或头像。
async function show(page) {
  hide(page)
  const app = getApp()
  const owner = !app.demo && app.accountOwner()
  const visit = page.identityVisit = {}
  const draw = () => {
    if (page.identityVisit !== visit) return
    clearTimeout(page.expiryTimer)
    const data = view(app)
    page.setData(data)
    if (data.vip) {
      // 用户停留在当前页跨过到期时刻时，自动移除徽章。长周期分段计时，避免溢出。
      const left = app.member.status.expiresAt - Date.now()
      page.expiryTimer = setTimeout(draw, Math.min(86400000, Math.max(1, left + 1)))
    }
  }
  draw()
  if (!owner) return
  try {
    await app.member.refresh({ owner, share: true })
  } catch (error) {
    // 断网时可继续显示本次已确认且未到期的权益，不阻塞个人信息和本地记账。
  }
  draw()
}

module.exports = { view, show, hide }
