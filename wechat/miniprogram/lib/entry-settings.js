const B = require('./book')

// 选择习惯与未完成的输入只属于当前设备。账本恢复后会有新的 generation。
function scope(app) {
  if (app.demo) return 'demo'
  const owner = app.accountOwner()
  const space = app.space
  const tokens = [app.base || '', owner || '', space ? space.id : 'main', space ? space.generation || 0 : 0]
  return 'orange.entry.1.' + tokens.map((s) => encodeURIComponent(s).replace(/\./g, '%2E')).join('.')
}

function read(app, name) {
  try {
    const value = app.demo ? (app.demoEntry || {})[name] : wx.getStorageSync(scope(app) + '.' + name)
    return value && typeof value === 'object' ? value : null
  } catch (e) {
    return null
  }
}
function write(app, name, value) {
  try {
    if (app.demo) app.demoEntry = { ...app.demoEntry, [name]: value }
    else if (value == null) wx.removeStorageSync(scope(app) + '.' + name)
    else wx.setStorageSync(scope(app) + '.' + name, value)
    return true
  } catch (e) {
    return false
  }
}

function settings(app) {
  const raw = read(app, 'settings') || {}
  const { categories, wallets } = app.book
  const pinned = new Set(Array.isArray(raw.pins) ? raw.pins : [])
  const pins = categories.filter((c) => pinned.has(c.id)).map((c) => c.id)
  const fixed = raw.mode === 'fixed' && wallets.some((w) => w.enabled && w.id === raw.fixed) ? raw.fixed : ''
  let mode = raw.mode === 'order' || raw.mode === 'fixed' ? raw.mode : 'last'
  if (mode === 'fixed' && !fixed) mode = 'order'
  const last = wallets.some((w) => w.enabled && w.id === raw.last) ? raw.last : ''
  return { mode, fixed, last, pins }
}
function walletChoice(items, prefs) {
  const target = prefs.mode === 'last' ? prefs.last : prefs.mode === 'fixed' ? prefs.fixed : ''
  return items.find((w) => w.enabled && w.id === target) || items.find((w) => w.enabled)
}
function walletOptions(wallets, prefs) {
  const enabled = wallets.filter((w) => w.enabled)
  const options = ['记住上次使用', '按列表顺序', ...enabled.map((w) => '固定 · ' + w.name)]
  const choice = walletChoice(wallets, prefs)
  const selected = prefs.mode === 'last' ? 0 : prefs.mode === 'order' ? 1 :
    2 + enabled.findIndex((w) => w.id === choice.id)
  return { options, selected, first: choice.id }
}
function setWallet(app, index) {
  const prefs = settings(app)
  const wallet = app.book.wallets.filter((w) => w.enabled)[index - 2]
  if (index !== 0 && index !== 1 && !wallet) return false
  prefs.mode = index === 0 ? 'last' : index === 1 ? 'order' : 'fixed'
  prefs.fixed = wallet ? wallet.id : ''
  return write(app, 'settings', prefs)
}
function remember(app, method) {
  const prefs = settings(app)
  if (prefs.last === method || !app.book.wallets.some((w) => w.enabled && w.id === method)) return true
  return write(app, 'settings', { ...prefs, last: method })
}

// 只改变记账页的显示顺序。置顶组和普通组内都沿用分类管理中的排序。
function order(items, pins) {
  const marked = new Set(pins)
  return items.filter((c) => marked.has(c.id)).concat(items.filter((c) => !marked.has(c.id)))
}
function togglePin(app, id) {
  const prefs = settings(app)
  B.check(app.book.categories.some((c) => c.id === id), '分类不存在，请刷新后重试')
  const pin = !prefs.pins.includes(id)
  prefs.pins = pin ? prefs.pins.concat(id) : prefs.pins.filter((x) => x !== id)
  B.check(write(app, 'settings', prefs), '偏好保存失败，请检查本机存储空间')
  return pin
}
function clearSpace(app) {
  if (app.space && !app.demo) {
    write(app, 'settings', null)
    write(app, 'drafts', null)
  }
}

module.exports = { scope, read, write, settings, walletChoice, walletOptions, setWallet, remember, order, togglePin, clearSpace }
