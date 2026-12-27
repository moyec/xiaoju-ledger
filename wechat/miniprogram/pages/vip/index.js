const U = require('../../lib/ui')
const B = require('../../lib/book')
const { catalog, yuan, canPay } = require('../../lib/member')
const rights = [
  ['book', '更多账本', '生活、旅行分开记'],
  ['home', '家庭共享', '邀请家人一起记'],
  ['dates', '便捷记账', '模板与周期不限量'],
  ['wallet', '资产管理', '转账、还款与调账'],
  ['chartOn', '年度报告', '跨月与多维分析'],
  ['folder', '历史版本', '保存云端快照'],
  ['flower', '专属装扮', '小橘换装与主题'],
  ['pig', '储蓄目标', '跟踪目标进度'],
].map(([icon, label, note]) => ({ icon, label, note }))
const states = { PENDING: '待确认', PAID: '已支付', CLOSED: '已关闭', REFUNDED: '已退款' }
Page({
  ...U.basic(),
  data: { title: '会员中心', reading: false, agreed: false, rights, plans: [], orders: [], loading: true, busy: false, selected: {} },
  onLoad() {
    this.setData({ ui: U.layout(), demo: getApp().demo })
  },
  onShow() {
    if (!this.data.busy) this.load()
  },
  onUnload() { this.serial = (this.serial || 0) + 1 },
  async load() {
    const app = getApp()
    const round = this.serial = (this.serial || 0) + 1
    this.setData({ loading: true, error: '', plans: [], selected: {}, enabled: false, agreed: false })
    this.display()
    const account = app.demo || !app.member.owner ? null : app.member.resume()
      .then(() => { if (this.serial === round) this.display() })
      .catch((e) => { if (this.serial === round) this.setData({ accountError: e.message, ready: false, trial: false }) })
    try {
      const data = await catalog(app.api)
      if (this.serial !== round) return
      const plans = data.plans
      const supported = data.paymentAvailable && canPay(wx, data)
      const selected = plans.find((p) => p.code === this.chosen) ||
        plans.find((p) => p.recommended) || plans[0] || {}
      this.setData({
        plans, selected, enabled: !app.demo && supported, unavailable: data.paymentAvailable && !supported,
        verificationAvailable: data.verificationAvailable === true, trialDays: data.trialDays,
      })
    } catch (e) {
      if (this.serial === round) this.setData({ error: e.message })
    } finally {
      if (this.serial === round) this.setData({ loading: false })
    }
    await account
  },
  display() {
    const { member, demo } = getApp()
    const status = !demo && member.status
    this.setData({
      logged: !!(!demo && member.owner), active: !demo && member.active(),
      paused: !!(status && status.paused), trial: !!(status && status.trialAvailable), ready: !!status, accountError: '',
      until: status && status.expiresAt ? B.date(new Date(status.expiresAt)) + ' ' + B.now(new Date(status.expiresAt)) : '',
    })
  },
  select(e) {
    if (this.data.busy) return
    this.chosen = e.currentTarget.dataset.code
    this.setData({ selected: this.data.plans.find((p) => p.code === this.chosen) })
  },
  async act(action) {
    if (this.data.busy || getApp().demo) return
    this.setData({ busy: true })
    try {
      await action(getApp().member)
      this.display()
    } catch (e) {
      let content = e.message || '请稍后重试'
      if (e.code === 'PRICE_CHANGED' || e.code === 'TRIAL_USED') {
        const before = this.data.selected
        this.agreeReset()
        await this.load()
        if (e.code === 'PRICE_CHANGED') {
          const after = this.data.plans.find((p) => p.code === before.code)
          if (this.data.error) content = '套餐已调整，暂时无法获取最新价格。请联网后重试。'
          else if (!after) content = '套餐已调整，原套餐已下架。请选择其他套餐。'
          else if (after.priceFen !== before.priceFen || after.months !== before.months) {
            const label = (p) => p.title + ' ' + p.price + ' / ' + p.months + ' 个月'
            content = '套餐已调整，本次未下单。\n原套餐　' + label(before) +
              '\n新套餐　' + label(after) + '\n请核对后重新确认。'
          }
        }
      }
      wx.showModal({ title: '小橘提示', content, showCancel: false })
    } finally {
      this.setData({ busy: false })
    }
  },
  login() {
    U.confirm('连接微信账号', '用于查询会员权益与订单。仅连接账号不会开启账本同步。', () =>
      this.act(async (member) => {
        await member.connect(getApp().accountOwner())
        await member.refresh()
      }), '连接')
  },
  disconnect() {
    if (this.data.busy) return
    U.confirm('断开微信账号？', '将切回日常账本，停止本机自动登录和云同步。已有账本和会员权益会保留，已订阅的微信提醒需在提醒页单独取消。', () =>
      this.act(async () => {
        try { await getApp().disconnectAccount() }
        finally {
          this.setData({ history: false, orders: [], agreed: false })
          this.display()
        }
        U.toast('已断开微信账号')
      }), '断开')
  },
  start() {
    U.confirm('开始免费试用', '本账号仅可试用一次，到期后不会自动扣费。', () =>
      this.act(async (member) => {
        await member.trial()
        U.toast('试用已生效')
      }), '开始试用')
  },
  agreeReset() { this.setData({ agreed: false }) },
  agree() { this.setData({ agreed: !this.data.agreed }) },
  // 在当前页面阅读，保留所选套餐与勾选状态。查看说明本身不等于同意购买。
  terms() {
    if (this.data.busy) return
    this.setData({ reading: true, title: '会员服务说明' })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  back() {
    if (!this.data.reading) return U.back()
    this.setData({ reading: false, title: '会员中心' })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  buy() {
    if (this.data.reading || !this.data.enabled || this.data.busy || !this.data.ready) return
    if (!this.data.agreed) return U.toast('请先阅读并同意会员服务说明')
    const plan = this.data.selected
    U.confirm('确认微信支付', plan.title + '会员 · ' + plan.months +
      ' 个月，共 ' + plan.price + '，不自动续费。', () => this.act(async (member) => {
      const result = await member.pay(plan)
      this.agreeReset()
      if (result.state === 'PENDING') {
        // 结果未确认时保留本次请求号，避免再次点击生成另一笔收费订单。
        U.toast('支付结果待确认，请先核对订单')
        await this.list()
        return
      }
      U.toast(states[result.state] || '请在订单记录中核对')
      if (this.data.history) await this.list()
    }), '确认')
  },
  async list() {
    const rows = await getApp().member.call('GET', '/vip/orders')
    this.setData({ history: true, orders: rows.map((r) => ({
      ...r, date: B.date(new Date(r.createdAt)), price: yuan(r.amountFen), label: states[r.state],
    })) })
  },
  history() {
    if (this.data.history) return this.setData({ history: false })
    this.act(() => this.list())
  },
  check(e) {
    this.act(async (member) => {
      const r = await member.confirm(e.currentTarget.dataset.id)
      await this.list()
      U.toast(states[r.state] || '核对中')
    })
  },
})
