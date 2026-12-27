// 只允许在本机配置接口地址，未设置时保留离线记账功能。
const site = require('./site')

function endpoint(wx) {
  const apiBase = site.apiBase || ''
  if (!wx || !wx.getAccountInfoSync || !wx.login || !wx.request) return ''
  let envVersion
  try {
    envVersion = wx.getAccountInfoSync().miniProgram.envVersion
  } catch (error) {
    // 微信运行环境暂时不可用时，保留本地记账能力。
    return ''
  }
  return ['develop', 'trial', 'release'].includes(envVersion) ? apiBase : ''
}

module.exports = endpoint
