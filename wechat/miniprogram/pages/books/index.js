const U = require('../../lib/ui')
const B = require('../../lib/book')
const Spaces = require('../../lib/spaces')
const names = { main: '默认账本 · 固定保留', private: '个人账本', family: '家庭共享' }

Page({
  ...U.basic(),
  data: {
    ui: {}, title: '我的账本', rows: [], mode: 'list', form: {}, members: [], snapshots: [],
    selected: {}, kind: 'private', busy: false, invitation: '', deleted: [],
  },
  onLoad() {
    const app = getApp()
    this.setData({ ui: U.layout(), demo: app.demo, logged: !!app.member.owner, active: Spaces.current(app) })
  },
  onShow() {
    const app = getApp()
    if (app.member.owner && !app.demo) this.retry()
  },
  onSyncChange() { this.setData({ sync: getApp().sync.view().label }) },
  back() {
    if (this.data.mode === 'list') return U.back()
    this.setData({ mode: 'list', title: '我的账本', invitation: '', form: {}, deleted: [], problem: '' })
  },
  async run(operation) {
    if (this.data.busy || getApp().demo) return
    this.setData({ busy: true, problem: '' })
    try { await operation() }
    catch (e) { this.setData({ problem: e.message || '请稍后重试' }) }
    finally { this.setData({ busy: false }) }
  },
  async load() {
    const app = getApp()
    const items = await Spaces.list(app)
    const id = app.space ? app.space.id : app.member.owner
    this.items = items
    const rows = items.map((v) => ({ ...v, label: names[v.kind], active: v.id === id }))
    const selected = rows.find((v) => v.id === id)
    this.setData({
      rows, logged: true, selected: selected || {}, active: Spaces.current(app), sync: app.sync.view().label,
      extra: !!app.space, revoked: !!(app.space && app.space.revoked),
      synced: app.sync.view().enabled, paid: rows.some((v) => v.kind === 'main' && v.premium),
    })
    if (selected && selected.owner && selected.kind === 'family') {
      const members = await this.request('GET', '/members')
      // 有新成员加入，生成过的一次性邀请码已失效。
      const joined = members.some((m) => !this.data.members.some((prior) => prior.accountId === m.accountId))
      this.setData({ members, invitation: joined ? '' : this.data.invitation })
    } else this.setData({ members: [], invitation: '' })
  },
  login() {
    const app = getApp()
    U.confirm('连接微信账号', '查看云端账本和家庭邀请。不会自动上传本机日常账本。', () => this.run(async () => {
      await app.member.connect(app.accountOwner())
      await app.member.refresh()
      await this.load()
    }), '连接')
  },
  retry() { this.run(() => this.data.mode === 'trash' ? this.loadTrash() : this.load()) },
  request(method, tail, data) {
    return getApp().member.call(method, Spaces.route(this.data.selected, tail), data)
  },
  async activate(item) {
    const app = getApp()
    await Spaces.switchTo(app, item, wx, app.base)
    await this.load()
    this.setData({ mode: 'list', form: {}, invitation: '', title: '我的账本' })
    U.toast('已切换到' + item.title)
  },
  choose(e) {
    const item = this.items.find((r) => r.id === e.currentTarget.dataset.id)
    if (item && !Spaces.same(item, this.data.selected)) this.run(() => this.activate(item))
  },
  local() {
    try {
      if (getApp().sync.busy) return U.toast('请等待同步完成')
      Spaces.main(getApp())
      getApp().sync.run()
      U.back()
    } catch (e) { U.toast(e.message) }
  },
  edit(e) {
    const mode = e.currentTarget.dataset.mode
    const titles = { create: '新建账本', join: '加入家庭账本', rename: '修改账本名称' }
    if (mode === 'create' && !this.data.paid) return U.memberPrompt('新建账本')
    this.setData({
      mode, title: titles[mode], kind: 'private', problem: '',
      form: { title: mode === 'rename' ? this.data.selected.title : '', alias: '', token: '' },
    })
  },
  kind(e) { this.setData({ kind: e.currentTarget.dataset.kind }) },
  input(e) { this.setData({ form: { ...this.data.form, [e.currentTarget.dataset.field]: e.detail.value } }) },
  save() {
    const app = getApp(), { form, mode, kind } = this.data
    if (mode === 'join' && (!form.token.trim() || !form.alias.trim())) return U.toast('请填入邀请码和昵称')
    if (mode !== 'join' && !form.title.trim()) return U.toast('请填写账本名称')
    this.run(async () => {
      if (mode === 'rename') {
        await this.request('PUT', '', { title: form.title.trim() })
        await this.load()
        this.back()
        return
      }
      const joined = mode === 'join'
      const item = await app.member.call('POST', joined ? '/books/join' : '/books', joined ?
        { token: form.token.trim(), alias: form.alias.trim() } : { title: form.title.trim(), kind })
      this.back()
      await this.activate(item)
    })
  },
  invite() {
    U.confirm('生成一次性邀请码', '持码人可以加入并查看、编辑这本账。新码会替换旧码，请只交给家人。', () =>
      this.run(async () => {
        const result = await this.request('POST', '/invite', {})
        this.setData({ invitation: result.token })
      }), '生成')
  },
  copy() {
    if (wx.setClipboardData) wx.setClipboardData({ data: this.data.invitation })
    else U.toast('长按邀请码复制')
  },
  cancel() {
    this.run(async () => {
      await this.request('DELETE', '/invite')
      this.setData({ invitation: '' })
      U.toast('已撤销邀请码')
    })
  },
  remove(e) {
    const member = e.currentTarget.dataset.id, app = getApp()
    const leave = !member
    if (leave && (app.sync.view().dirty || app.sync.busy)) return U.toast('请先同步本机修改')
    U.confirm(leave ? '退出共享账本？' : '移除这位成员？', '将不能继续访问此云端账本，之前共同记录的账单会保留。', () =>
      this.run(async () => {
        await this.request('DELETE', '/members/' + (member || app.member.owner))
        if (leave) Spaces.main(app)
        await this.load()
      }), leave ? '退出' : '移除', true)
  },
  deleteBook() {
    const app = getApp(), target = this.data.selected, origin = app.sync
    if (this.data.busy || !target.owner || !Spaces.same(target, app.space)) return
    if (origin.busy) return U.toast('请等待同步完成')
    const state = origin.view()
    if (state.dirty || state.conflict || state.problem || !state.enabled) {
      return U.confirm('请先核对同步状态', '回收站只能恢复云端数据。请先处理本机修改，再删除账本。', () => U.open('sync'), '去同步')
    }
    const family = target.kind === 'family'
    const notice = family ? '所有成员立即失去访问权，邀请码失效。恢复后需重新邀请。' : '日常账本不受影响。'
    U.confirm(family ? '删除家庭账本？' : '删除个人账本？',
      '「' + target.title + '」将在回收站保留 30 天，到期永久删除。' + notice, () => {
        if (origin !== app.sync || !Spaces.same(target, this.data.selected)) return U.toast('账本已变化，请重新确认')
        this.run(() => Spaces.recycle(app, target))
      }, '删除', true)
  },
  trash() {
    if (this.data.busy) return
    this.setData({ mode: 'trash', title: '账本回收站', deleted: [], invitation: '' })
    this.run(() => this.loadTrash())
  },
  async loadTrash() {
    const app = getApp(), owner = app.member.owner
    const items = await app.member.call('GET', '/books/trash')
    if (this.data.mode !== 'trash' || owner !== app.member.owner) return
    const deleted = items.map((item) => {
      const end = new Date(item.expiresAt)
      const days = Math.ceil((item.expiresAt - Date.now()) / 86400000)
      return { ...item, label: names[item.kind], until: B.date(end) + ' ' + B.now(end),
        remaining: days > 1 ? '剩 ' + Math.min(days, 30) + ' 天' : '即将到期' }
    })
    this.setData({ deleted, hasFamily: deleted.some((item) => item.kind === 'family') })
  },
  restoreBook(e) {
    const target = this.data.deleted.find((row) => row.id === e.currentTarget.dataset.id)
    if (!target || this.data.busy) return
    const app = getApp(), owner = app.member.owner
    const family = target.kind === 'family'
    U.confirm(family ? '恢复家庭账本？' : '恢复个人账本？',
      '「' + target.title + '」及其历史版本将回到我的账本。' +
      (family ? '原成员不会自动加入，需重新生成邀请码。' : '当前使用的账本不会改变。'), () =>
      this.run(async () => {
        B.check(owner === app.member.owner && this.data.mode === 'trash' &&
          this.data.deleted.some((r) => Spaces.same(r, target)), '账本已变化，请重新确认')
        await app.member.call('POST', Spaces.route(target, '/restore'), {})
        this.back()
        await this.load()
        U.toast('已恢复到我的账本')
      }), '恢复')
  },
  versions() {
    if (!this.data.paid) return U.memberPrompt('历史版本')
    if (!this.data.synced) return U.open('sync')
    this.run(async () => {
      const rows = await this.request('GET', '/history')
      this.showVersions(rows)
    })
  },
  showVersions(rows) {
    const snapshots = rows.map((r) => ({ ...r, when: B.date(new Date(r.createdAt)) + ' ' + B.now(new Date(r.createdAt)) }))
    this.setData({ mode: 'history', title: '历史版本', snapshots })
  },
  async ensureSynced() {
    const app = getApp()
    B.check(!app.sync.busy && !app.sync.conflict, '请先完成当前同步')
    await app.sync.run()
    const view = app.sync.view()
    B.check(view.enabled && !view.dirty && !view.problem && !view.conflict && !view.busy, '请先在云端同步中核对账本')
  },
  capture() {
    this.run(async () => {
      await this.ensureSynced()
      this.showVersions(await this.request('POST', '/history', {}))
      U.toast('云端已保留当前版本')
    })
  },
  restore(e) {
    const row = this.data.snapshots[Number(e.currentTarget.dataset.index)]
    const app = getApp()
    U.confirm('恢复到 ' + row.when + '？', '先同步本机修改，恢复前会保留当前账本。' +
      (this.data.selected.kind === 'family' ? '家庭成员也会收到恢复后的版本。' : ''), () => this.run(async () => {
      await this.ensureSynced()
      const origin = app.sync, tag = app.storage.metadata().tag
      const snapshot = await this.request('GET', '/history/' + row.id)
      B.validateBackup(snapshot.book)
      B.check(origin === app.sync && app.storage.metadata().tag === tag, '账本已变化，请重新确认')
      if (!app.update(snapshot.book, { restore: true })) return
      await this.ensureSynced()
      this.showVersions(await this.request('GET', '/history'))
      U.toast('已恢复历史版本')
    }), '恢复', true)
  },
})
