// 微信支付直连商户。收银台只使用这笔订单的服务端签名参数。
function available(wx) {
  try {
    return typeof wx.requestPayment === 'function' && (!wx.canIUse || wx.canIUse('requestPayment'))
  } catch (e) { return false }
}

// 仅在已开放的终端显示入口。旧服务端返回的其他支付参数不能发起商户支付。
function canPay(wx, info) {
  if (!available(wx) || !info || info.paymentMethod !== 'WECHAT_PAY') return false
  try {
    const device = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()
    const platform = String(device.platform || '').toLowerCase()
    return !!platform && (platform !== 'ios' || info.iosAvailable === true)
  } catch (e) { return false }
}

async function invoke(wx, data) {
  if (!available(wx)) throw Error('当前微信暂不支持购买，请检查微信版本')
  const { timeStamp, nonceStr, package: pkg, signType, paySign } = data || {}
  if (typeof timeStamp !== 'string' || !/^\d{10}$/.test(timeStamp) ||
      typeof nonceStr !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(nonceStr) ||
      typeof pkg !== 'string' || pkg === 'prepay_id=null' || !/^prepay_id=[A-Za-z0-9_-]{1,64}$/.test(pkg) ||
      signType !== 'RSA' || typeof paySign !== 'string' || !/^[A-Za-z0-9+/]{340,342}={0,2}$/.test(paySign)) {
    throw Error('支付信息已失效，请重新获取订单')
  }
  return new Promise((resolve, reject) => {
    // 不透传服务端返回的额外字段，也不把金额或商户凭据传给微信前端。
    wx.requestPayment({
      timeStamp, nonceStr, package: pkg, signType, paySign,
      success: resolve,
      fail: (e) => reject(Error(/cancel/i.test((e && e.errMsg) || '') ? '已取消支付' : '支付未完成，可在订单记录中核对')),
    })
  })
}

module.exports = { available, canPay, invoke }
