const U = require('../../lib/ui')
const Recovery = require('../../lib/recovery')
Page({
  ...U.basic(),
  data: { ui: {}, title: '最近删除', rows: [], retention: Recovery.retention },
  onShow() {
    this.setData({ ui: U.layout() })
    this.refresh()
  },
  refresh() {
    const app = getApp()
    if (!app.demo && app.blocked) return this.setData({ rows: [], hint: '请先恢复本机账本。' })
    try {
      this.setData({ rows: Recovery.recent(app).map((e) => Recovery.describe(e, app.book.hide)), demo: app.demo, hint: '' })
    } catch (err) {
      this.setData({ hint: '暂时无法读取最近删除，请稍后再试。', rows: [] })
    }
  },
  restore(e) {
    const { id } = e.currentTarget.dataset
    const item = this.data.rows.find((r) => r.id === id)
    if (!item) return
    const app = getApp()
    U.confirm('恢复这笔账单？',
      item.when + ' · ' + item.title + '\n将恢复到原记账日期。' +
      (app.sync.view().enabled ? '恢复后会同步到云端。' : ''),
      () => {
        if (Recovery.restore(app, id)) U.toast('已恢复到 ' + item.when.slice(0, 7))
        this.refresh()
      }, '恢复')
  },
  forget(e) {
    const id = e.currentTarget.dataset.id
    const app = getApp()
    if (this.data.hint || (!app.demo && app.blocked) || !this.data.rows.length) return
    const demo = app.demo
    const item = this.data.rows.find((r) => r.id === id)
    if (id && !item) return
    U.confirm(item ? '移除这条删除记录？' : '清空最近删除？',
      (item ? item.when + ' · ' + item.title : '共 ' + this.data.rows.length + ' 笔') +
      '\n移除后无法从这里恢复。当前账本不受影响。',
      () => {
        try {
          if (app.demo !== demo) return
          Recovery.forget(app, id)
          this.refresh()
          U.toast(item ? '已移除' : '已清空')
        } catch (err) { U.toast('移除失败，请重试') }
      }, item ? '移除' : '清空', true)
  },
})
