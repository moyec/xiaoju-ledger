// 图标编码也是服务端白名单。保留旧账本的原始 ID，改名不会改变内置支付方式的身份。
// bank 是历史图标编码，1.5.2 起对应抖音。银行卡仍用 debit，资产类型 bank 的含义不变。
const choices = [
  ['wxpay', '微信支付'], ['alipay', '支付宝'], ['debit', '银行卡'], ['cash', '现金'],
  ['credit', '信用卡'], ['purse', '零钱包'], ['envelope', '红包'], ['savings', '储蓄'],
  ['bank', '抖音'], ['voucher', '礼品卡'], ['scan', '扫码'], ['coin', '金币'],
].map(([id, name]) => ({ id, name }))
const defaults = { p0: 'wxpay', p1: 'alipay', p2: 'debit', p3: 'cash' }
const byType = { cash: 'cash', bank: 'debit', credit: 'credit' }

function builtin(id) {
  return Object.prototype.hasOwnProperty.call(defaults, id)
}

function valid(value) {
  return choices.some((item) => item.id === value)
}

// 尚未选过图标的旧数据按名称、内置编号和账户类型回退。只在展示时补齐，不主动改动旧账本。
function icon(wallet, type = wallet.type) {
  if (valid(wallet.icon)) return wallet.icon
  const exact = choices.find((v) => v.name === wallet.name)
  if (exact) return exact.id
  if (builtin(wallet.id)) return defaults[wallet.id]
  if (byType[type]) return byType[type]
  if (/微信/.test(wallet.name)) return 'wxpay'
  if (/支付宝/.test(wallet.name)) return 'alipay'
  if (/抖音/.test(wallet.name)) return 'bank'
  if (/信用|花呗/.test(wallet.name)) return 'credit'
  if (/银行|储蓄卡/.test(wallet.name)) return 'debit'
  if (/现金/.test(wallet.name)) return 'cash'
  return 'purse'
}

// 只为当前页面计算一次，避免明细列表按每笔账单查找账户和图标。
function displayList(book, list = book.wallets) {
  const types = Object.create(null)
  if (book.extras) for (const asset of book.extras.assets) types[asset.id] = asset.type
  return list.map((wallet) => ({ ...wallet, icon: icon(wallet, types[wallet.id]) }))
}

// 导入缺少内置项的旧备份时，保留当前账本已存在的内置支付方式。停用后不影响备份选中的默认项。
function keepDefaults(current, incoming) {
  const ids = new Set(incoming.wallets.map((w) => w.id))
  const missing = current.wallets.filter((w) => builtin(w.id) && !ids.has(w.id))
  if (!missing.length) return incoming
  return { ...incoming, wallets: incoming.wallets.concat(missing.map((w) => ({ ...w, enabled: false }))) }
}

module.exports = { choices, builtin, valid, icon, displayList, keepDefaults }
