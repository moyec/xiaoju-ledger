const B = require('./book')
const channel = require('./pay-channel')

function yuan(fen) {
  return '¥' + B.money(fen, true)
}

// 报价只来自本次请求。接口失败、分值非法或无上架套餐时，不显示旧价或生成订单。
async function catalog(api) {
  const data = await api.plans()
  const check = (ok) => B.check(ok, '套餐暂时无法读取，请稍后重试')
  check(data && Array.isArray(data.plans) && Number.isInteger(data.trialDays) && data.trialDays >= 0)
  const ids = new Set()
  const plans = data.plans.map((p) => {
    check(p && typeof p.code === 'string' && p.code && !ids.has(p.code) &&
      typeof p.title === 'string' && p.title && typeof p.quote === 'string' && p.quote &&
      Number.isInteger(p.months) && p.months > 0 && p.months <= 120 &&
      Number.isSafeInteger(p.priceFen) && p.priceFen > 0)
    ids.add(p.code)
    return { ...p, price: yuan(p.priceFen), average: yuan(Math.round(p.priceFen / p.months)) }
  })
  return { ...data, plans, paymentAvailable: data.paymentAvailable === true && !!plans.length }
}

class Member {
  constructor(api, store) {
    this.api = api
    this.store = store
    this.key = 'orange.member.owner.' + (api.server || 'local')
    this.owner = ''
    this.status = null
    this.reading = null
    this.pending = null
    try { this.owner = api.configured && store.getStorageSync(this.key) || '' } catch (e) {}
  }

  active() {
    const s = this.status
    return !!(s && s.active === true && !s.paused && Number.isFinite(s.expiresAt) && s.expiresAt > Date.now())
  }

  async connect(expected) {
    const account = await this.api.account(expected || this.owner)
    if (this.owner && this.owner !== account) {
      // 切换账号时不沿用上一个人的徽章、在途查询或待核对订单。
      this.reading = null
      this.status = null
      this.remember(null)
    }
    this.owner = account
    try { this.store.setStorageSync(this.key, account) } catch (e) {}
    return account
  }

  async call(method, route, data) {
    B.check(this.owner, '请先连接微信账号')
    return this.api.call(this.owner, method, route, data)
  }

  async postWithCode(route, data) {
    B.check(this.owner, '请先连接微信账号')
    return this.api.postWithCode(this.owner, route, data)
  }

  // 两个资料页与应用回到前台时可以共用查询。支付确认等写操作后一定重新查。
  // 只开通云同步的设备使用已授权的账户，读取权益不会另存登录标识或开启同步。
  async refresh({ owner = this.owner, share = false } = {}) {
    if (!owner || (this.owner && this.owner !== owner)) return
    if (share && this.reading && this.reading.owner === owner) return this.reading.promise
    const read = { owner }
    this.reading = read
    read.promise = this.readStatus(read)
    return read.promise
  }

  async readStatus(read) {
    const { owner } = read
    try {
      const status = await this.api.call(owner, 'GET', '/vip')
      if (this.reading === read && (!this.owner || this.owner === owner) &&
          status && typeof status.active === 'boolean') {
        this.owner = owner
        this.status = status
      }
      return this.status
    } catch (error) {
      if (this.reading === read && error.code === 'ACCOUNT_MISMATCH') this.status = null
      throw error
    } finally {
      if (this.reading === read) this.reading = null
    }
  }

  async trial() {
    const owner = this.owner
    const status = await this.call('POST', '/vip/trial', {})
    if (owner === this.owner) {
      this.reading = null
      this.status = status
    }
    return this.status
  }

  // 请求号在预下单前保存。只保留核对订单所需的标识，不保存支付签名、登录码或会话。
  remember(attempt) {
    this.pending = attempt
    try {
      if (attempt) this.store.setStorageSync(this.key + '.purchase', attempt)
      else this.store.removeStorageSync(this.key + '.purchase')
    } catch (e) {}
  }

  attempt() {
    let saved = this.pending
    if (!saved) {
      try { saved = this.store.getStorageSync(this.key + '.purchase') } catch (e) {}
    }
    if (!saved || !this.owner || saved.owner !== this.owner || !Number.isFinite(saved.deadline) ||
        saved.deadline <= Date.now() || typeof saved.id !== 'string' || !/^[a-zA-Z0-9_-]{8,64}$/.test(saved.id) ||
        (saved.orderNo && !/^[a-f0-9]{32}$/.test(saved.orderNo))) return null
    return saved
  }

  async resume() {
    const last = this.attempt()
    if (last && last.awaiting && last.orderNo) {
      try {
        await this.confirm(last.orderNo)
        return this.status
      }
      catch (e) { /* 查单服务暂时不可用时，会员状态仍可独立读取。 */ }
    }
    return this.refresh()
  }

  async pay(plan) {
    B.check(this.owner, '请先连接微信账号')
    B.check(channel.available(this.store), '当前微信暂不支持购买，请检查微信版本')
    const saved = this.attempt()
    const attempt = saved && saved.quote === plan.quote ? saved : {
      owner: this.owner, quote: plan.quote, id: B.id(), deadline: Date.now() + 14 * 60000,
    }
    // 收银台已返回成功或中途退出，优先查原单，避免重复唤起收银台。
    if (attempt.awaiting && attempt.orderNo) return this.confirm(attempt.orderNo)
    this.remember(attempt)
    let result
    try {
      result = await this.postWithCode('/vip/orders', {
        planCode: plan.code, quote: plan.quote, requestId: attempt.id,
      })
    } catch (e) {
      if (e.code === 'PRICE_CHANGED') this.remember(null)
      throw e
    }
    const order = result && result.order
    B.check(attempt.owner === this.owner && order && order.amountFen === plan.priceFen &&
      order.months === plan.months && /^[a-f0-9]{32}$/.test(order.orderNo) &&
      (!attempt.orderNo || attempt.orderNo === order.orderNo), '订单已更新，请重新确认')
    const open = { ...attempt, orderNo: order.orderNo, awaiting: true }
    this.remember(open)
    if (order.state === 'PENDING') {
      try {
        await channel.invoke(this.store, result.payment)
      } catch (e) {
        if (this.owner === attempt.owner) this.remember({ ...open, awaiting: false })
        throw e
      }
    }
    B.check(attempt.owner === this.owner, '微信账号已变更，请重新登录')
    return this.confirm(order.orderNo)
  }

  async confirm(orderNo) {
    const item = await this.call('POST', '/vip/orders/' + encodeURIComponent(orderNo) + '/confirm', {})
    B.check(item && item.orderNo === orderNo && ['PAID', 'CLOSED', 'PENDING', 'REFUNDED'].includes(item.state),
      '订单状态暂时无法核对')
    // 客户端支付成功不发放会员。查单和重新读取服务端权益均成功后再清除本地请求号。
    await this.refresh()
    const last = this.attempt()
    if (last && last.orderNo === orderNo && item.state !== 'PENDING') this.remember(null)
    return item
  }

  forget() {
    this.reading = null
    this.remember(null)
    this.status = null
    this.owner = ''
    try { this.store.removeStorageSync(this.key) } catch (e) {}
  }
}
module.exports = { Member, catalog, yuan, canPay: channel.canPay }
