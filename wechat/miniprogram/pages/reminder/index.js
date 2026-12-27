const U = require('../../lib/ui')
const B = require('../../lib/book')
const R = require('../../lib/reminders')

Page({
  ...U.basic(),
  data: { title: '记账提醒', ui: {}, time: '21:00', remote: {} },
  onLoad() {
    const app = getApp()
    const p = app.demo ? { time: '21:00', enabled: false, ...app.demoDaily } : R.read(wx)
    this.setData({ ui: U.layout(), demo: app.demo, local: p.enabled, time: p.time })
    if (!app.demo && app.member.owner) this.status()
  },
  connect() {
    U.confirm('查看微信提醒', '需要连接微信账号。订阅后会加密保存微信身份，用于发送这一次提醒。', () =>
      this.status(true), '连接')
  },
  async status(login = false) {
    const app = getApp()
    this.setData({ busy: true, problem: '' })
    try {
      if (login) await app.member.connect(app.accountOwner())
      this.present(await app.member.call('GET', '/reminder'))
    } catch (e) { this.setData({ problem: e.message }) }
    finally { this.setData({ busy: false }) }
  },
  present(remote) {
    const state = { SENT: '上次提醒已发出', FAILED: '上次未送达，请重新订阅', SENDING: '正在发送' }
    const when = new Date(remote.dueAt)
    const note = remote.state === 'WAITING' ? '已订阅 ' + B.date(when) + ' ' + B.now(when) :
      state[remote.state] || (remote.templateId ? '授权一次，发送一次' : '微信提醒暂未开放')
    this.setData({ remote, note, known: true })
  },
  change(e) { this.setData({ time: e.detail.value }) },
  toggle() { this.setData({ local: !this.data.local }) },
  save() {
    const app = getApp()
    const pref = { enabled: this.data.local, time: this.data.time }
    try {
      if (app.demo) app.demoDaily = pref
      else R.save(wx, pref)
      U.toast('提醒设置已保存')
    } catch (e) { U.toast('本机存储空间不足') }
  },
  async subscribe() {
    if (this.data.busy || this.data.demo) return
    this.setData({ busy: true })
    try {
      const next = await R.subscribe(wx, getApp().member, this.data.remote.templateId, this.data.time)
      this.present(next)
      U.toast('本次提醒已订阅')
    } catch (e) { U.toast(e.message) }
    finally { this.setData({ busy: false }) }
  },
  async cancel() {
    if (this.data.busy || this.data.demo) return
    this.setData({ busy: true })
    try { this.present(await getApp().member.call('DELETE', '/reminder')) }
    catch (e) { U.toast(e.message) }
    finally { this.setData({ busy: false }) }
  },
})
