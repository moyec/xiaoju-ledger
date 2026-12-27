const U = require('../../lib/ui')
const Delta = require('../../lib/delta')
const PER_PAGE = 5

Page({
  ...U.basic(),
  data: { ui: {}, title: '云端同步', state: {} },

  onLoad() {
    this.setData({ ui: U.layout() })
  },
  onShow() {
    this.onSyncChange()
    if (getApp().sync.deferred) getApp().sync.run()
  },
  onSyncChange() {
    const state = getApp().sync.view(), info = state.conflict
    if (!info || this.reviewId !== info.reviewId) {
      this.reviewId = info && info.reviewId
      this.picks = Object.create(null)
      this.settings = ''
      this.page = 0
      this.expanded = !!(info && (info.incremental || info.reviewAll))
    }
    this.setData({ state, ...this.reviewData(info) })
  },
  reviewData(info) {
    if (!info || !info.rows) return { reviewing: false, entries: [], selected: 0 }
    const rows = getApp().sync.reviewRows(info)
    if (rows.length !== info.rows) return { reviewing: false, stale: true, entries: [], selected: 0 }
    const start = this.page * PER_PAGE
    const selected = Object.keys(this.picks).length
    const entries = rows.slice(start, start + PER_PAGE).map((row, index) => ({
      ...row, number: start + index + 1, side: this.picks[row.id] || '',
    }))
    return {
      reviewing: this.expanded, stale: false, entries, selected, settingSide: this.settings,
      reviewPage: this.page + 1, reviewPages: Math.ceil(rows.length / PER_PAGE),
      complete: selected === rows.length && (!info.settings || !!this.settings),
    }
  },
  toggleReview() {
    this.expanded = !this.expanded
    this.onSyncChange()
  },
  turn(e) {
    const next = this.page + Number(e.currentTarget.dataset.step)
    if (next >= 0 && next < this.data.reviewPages) {
      this.page = next
      this.onSyncChange()
      wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    }
  },
  compareRow(e) {
    try {
      const id = e.currentTarget.dataset.id
      const content = getApp().sync.reviewDetail(this.data.state.conflict, id)
      wx.showModal({ title: '对比这笔账单', content, showCancel: false, confirmText: '知道了', confirmColor: '#95510c' })
    } catch (err) { U.toast(err.message) }
  },
  pick(e) {
    const { id, side } = e.currentTarget.dataset
    if (this.data.state.busy || !Delta.validSide(side)) return
    if (!id) this.settings = side
    else if (this.data.entries.some((r) => r.id === id)) this.picks[id] = side
    this.onSyncChange()
  },
  fillRemaining(e) {
    const { side } = e.currentTarget.dataset
    if (this.data.state.busy || !Delta.validSide(side)) return
    for (const row of getApp().sync.reviewRows(this.data.state.conflict)) {
      if (!this.picks[row.id]) this.picks[row.id] = side
    }
    this.onSyncChange()
  },
  resetPicks() {
    this.picks = Object.create(null)
    this.settings = ''
    this.onSyncChange()
  },
  applyPicks() {
    const { state, complete } = this.data, confirmed = state.conflict
    if (state.busy || !confirmed) return
    if (!complete) return U.toast('请先选完所有差异项')
    const sync = getApp().sync, rows = sync.reviewRows(confirmed)
    if (!rows.length || rows.length !== confirmed.rows) return U.toast('账本已更新，请重新核对')
    const choice = { rows: { ...this.picks }, settings: this.settings }
    const local = rows.filter((r) => choice.rows[r.id] === 'local').length
    const removed = rows.filter((r) => choice.rows[r.id] === 'local' ? r.noLocal : r.noRemote).length
    const extra = choice.settings ? '设置采用' + (choice.settings === 'local' ? '本机' : '云端') + '版本。' : ''
    U.confirm('按所选版本合并？',
      '本机 ' + local + ' 笔，云端 ' + (rows.length - local) + ' 笔。' +
      (removed ? '其中 ' + removed + ' 笔将不再保留。' : '') + extra +
      '合并前的两个版本会保存在本机「备份与恢复」，替换上次恢复点。',
      () => sync.run({ choice, confirmed }), '确认合并', removed > 0)
  },

  syncNow() {
    const state = this.data.state
    if (state.busy || state.reason) return
    const sync = getApp().sync
    if (state.enabled) return sync.run()
    U.confirm(
      '开启云端同步？',
      '通过微信登录后，账单、备注、预算、分类、支付方式、资产、周期规则、退款和设置将同步到服务端。不同账单自动合并，同一笔修改冲突时由你选择。',
      () => sync.run({ enable: true }),
      '开启同步',
    )
  },

  resolve(e) {
    if (this.data.state.busy) return
    const confirmed = this.data.state.conflict
    if (!confirmed) return
    const choice = e.currentTarget.dataset.choice
    if (!Delta.validSide(choice)) return
    const local = choice === 'local'
    if (confirmed.incremental) {
      const side = local ? '本机' : '云端'
      U.confirm(
        '冲突项保留' + side + '修改？',
        '只处理两端改法不同的账单或设置，其他修改会自动合并。替换前会在本机保留另一份账本作为恢复点。',
        () => getApp().sync.run({ choice, confirmed }),
        '确认合并',
      )
      return
    }
    U.confirm(
      local ? '使用本机账本？' : '使用云端账本？',
      local
        ? '本机账本将整本替换云端版本，其他设备也会收到此版本。' +
          (confirmed.available ? '替换前会在本机保存一份云端账本，更新上次恢复点。' : '')
        : '本机账本将被替换。替换前会在本机保存一份当前账本，更新上次恢复点。',
      () => getApp().sync.run({ choice, confirmed }),
      '确认替换',
      true,
    )
  },
  reviewAll() {
    const { state } = this.data
    if (state.busy || !state.conflict || !state.conflict.incompatible) return
    const sync = getApp().sync
    U.confirm('改为核对全部差异？', '将重置当前选择，列出两端所有不同的账单和设置，可重新逐笔选择。', () =>
      sync.run({ reviewAll: true, retry: true }), '重新核对')
  },
  compareAgain() {
    if (!this.data.state.busy) return getApp().sync.run({ retry: true })
  },

  disconnect() {
    if (this.data.state.busy) return
    if (getApp().space) {
      return U.confirm('切回日常账本？', '附加账本依赖云同步。切回日常账本后，可单独关闭日常账本的同步。', () => {
        try {
          require('../../lib/spaces').main(getApp())
          getApp().sync.run()
          U.back()
        } catch (e) { U.toast(e.message) }
      }, '切回')
    }
    U.confirm(
      '关闭云端同步？',
      '关闭后将只在本机记账。已上传的云端账本和本机记录都会保留。',
      async () => {
        const app = getApp()
        await app.sync.disconnect()
        if (!app.sync.view().enabled) {
          app.feedbackBadge = app.feedbackRead = null
          app.member.forget()
          app.profile.reset()
        }
      },
      '关闭同步',
    )
  },
  backup() {
    U.open('files', { mode: 'folder' })
  },
})
