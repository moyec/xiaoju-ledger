const B = require('./book')
const key = 'orange.daily.local'

function read(api) {
  try {
    const value = api.getStorageSync(key)
    if (value && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)) return value
  } catch (e) {}
  return { enabled: false, time: '21:00', dismissed: '' }
}
function save(api, data) {
  api.setStorageSync(key, { enabled: !!data.enabled, time: data.time, dismissed: data.dismissed || '' })
}
function visible(pref, book, today, time) {
  return pref.enabled && pref.time <= time && pref.dismissed !== today &&
    !book.records.some((row) => row.date === today)
}
// wx.requestSubscribeMessage 直接在用户点击中调用，只有明确接受后才向服务端登记一次。
async function subscribe(api, member, template, time) {
  B.check(template && typeof api.requestSubscribeMessage === 'function', '当前微信暂不支持订阅此提醒')
  await new Promise((resolve, reject) => {
    api.requestSubscribeMessage({
      tmplIds: [template],
      success: (res) => res[template] === 'accept' ? resolve() : reject(Error('未同意订阅，本次不会推送')),
      fail: () => reject(Error('未能订阅，请检查微信通知设置')),
    })
  })
  return member.postWithCode('/reminder', { time, templateId: template, receiptId: B.id() })
}
module.exports = { read, save, visible, subscribe }
