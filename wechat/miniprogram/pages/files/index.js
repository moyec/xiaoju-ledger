const B = require('../../lib/book')
const U = require('../../lib/ui')
const MAX_BYTES = 8 * 1024 * 1024
const sources = {
  local: '同步前的本机账本',
  mergeLocal: '合并前的本机账本',
  mergeCloud: '合并前的云端账本',
  cloud: '同步前的云端账本',
  import: '恢复前的本机账本',
}
function failure(e) {
  if (!String(e && e.errMsg).includes('cancel')) U.toast('文件操作失败，请重试或使用文本方式')
}
Page({
  ...U.basic(),
  data: { ui: {}, text: '', paste: false },
  onLoad(o) {
    const app = getApp(),
      isCSV = o.mode === 'export'
    this.setData({
      ui: U.layout(),
      title: isCSV ? '导出账单' : '备份与恢复',
      isCSV,
      demo: app.demo,
      blocked: !app.demo && app.blocked,
    })
    this.summary(app.month)
  },
  onShow() {
    if (!this.data.isCSV && !this.data.demo) this.refreshPoint()
  },
  refreshPoint() {
    try {
      const points = getApp().storage.points().map((p) => {
        const d = new Date(p.at)
        return {
          tag: p.tag, label: sources[p.source] || '上次替换前的账本', count: p.count,
          time: B.date(d) + ' ' + B.pad(d.getHours()) + ':' + B.pad(d.getMinutes()),
        }
      })
      this.setData({ points })
    } catch (error) {
      U.toast('恢复点暂时无法读取')
    }
  },
  restorePoint(e) {
    const point = this.data.points.find((p) => p.tag === e.currentTarget.dataset.tag)
    if (!point) return
    try {
      this.confirmRestore(getApp().storage.readPrevious(point.tag), point)
    } catch (error) {
      this.refreshPoint()
      wx.showModal({ title: '无法使用恢复点', content: '恢复点已变化或损坏，当前账本未修改。请尝试导入其他备份。', showCancel: false })
    }
  },
  clearPoint(e) {
    const point = this.data.points.find((p) => p.tag === e.currentTarget.dataset.tag)
    if (!point) return
    U.confirm('清除本机恢复点？', '清除「' + point.label + '」后无法用它找回旧账本。当前账本和云端数据不受影响。', () => {
      try {
        getApp().storage.clearPrevious(point.tag)
        this.refreshPoint()
        U.toast('恢复点已清除')
      } catch (error) {
        this.refreshPoint()
        U.toast('清除失败，请重试')
      }
    }, '清除', true)
  },
  summary(m) {
    const b = getApp().book,
      rows = B.inMonth(b, m),
      a = B.aggregate(rows)
    this.setData({
      ...U.monthData(m),
      all: b.records.length,
      count: rows.length,
      out: U.cash(b, a.out),
      income: U.cash(b, a.in),
      name: b.name,
    })
  },
  change(e) {
    this.summary(e.detail.value)
  },
  send(e) {
    const d = this.data,
      b = getApp().book,
      copy = e.currentTarget.dataset.copy
    if (d.isCSV && !d.count) return U.toast('这个月没有可导出的账单')
    const content = d.isCSV ? B.csv(b, d.month) : JSON.stringify(b)
    const name = 'xiaoju-yibi-' + (d.isCSV ? d.month + '.csv' : 'backup-' + B.date() + '.json')
    const text = copy
      ? '将把全部明文内容放入系统剪贴板。'
      : '文件包含未隐藏的账单金额和备注，请只保存到自己信任的位置。'
    U.confirm(
      copy ? '复制到剪贴板？' : '导出文件？',
      text,
      () => {
        if (copy) return wx.setClipboardData({ data: content, fail: failure })
        if (typeof wx.shareFileMessage !== 'function') return U.toast('当前环境请使用复制文本')
        const fs = wx.getFileSystemManager(),
          path = wx.env.USER_DATA_PATH + '/xiaoju-yibi-' + B.id() + (d.isCSV ? '.csv' : '.json')
        fs.writeFile({
          filePath: path,
          encoding: 'utf8',
          data: content,
          fail: failure,
          success: () => {
            wx.shareFileMessage({
              filePath: path,
              fileName: name,
              fail: failure,
              complete: () => fs.unlink({ filePath: path, fail: () => {} }),
            })
          },
        })
      },
      copy ? '复制' : '导出',
    )
  },
  paste() {
    this.setData({ paste: !this.data.paste, text: '' })
  },
  input(e) {
    this.setData({ text: e.detail.value })
  },
  restoreText() {
    this.review(this.data.text)
  },
  choose() {
    if (typeof wx.chooseMessageFile !== 'function') return this.paste()
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['json'],
      fail: failure,
      success: (r) => {
        const file = r.tempFiles[0]
        if (!file || file.size > MAX_BYTES) return U.toast('请选择 8 MB 内的备份文件')
        wx.getFileSystemManager().readFile({
          filePath: file.path,
          encoding: 'utf8',
          success: (x) => this.review(x.data),
          fail: failure,
        })
      },
    })
  },
  review(text) {
    let next
    try {
      B.check(typeof text === 'string' && text.length && text.length <= MAX_BYTES)
      next = B.validateBackup(JSON.parse(text.replace(/^\uFEFF/, '')))
    } catch (e) {
      return wx.showModal({
        title: '无法恢复',
        content: '文件损坏或格式不兼容。请使用小橘记一笔导出的 JSON 备份。原账本未更改。',
        showCancel: false,
      })
    }
    this.confirmRestore(next)
  },
  confirmRestore(next, point) {
    const app = getApp()
    if (app.demo) return U.toast('请先退出示例账本')
    const original = app.book
    const shared = app.space && app.space.kind === 'family'
    if (shared && !app.space.owner) return U.toast('仅创建者可以整本恢复家庭账本')
    const after = app.blocked
      ? '本机账本无法读取，恢复后请重新开启同步。'
      : '将替换当前 ' + original.records.length + ' 笔账单和设置。已有账本会保存为新的本机恢复点。'
    U.confirm(
      point ? '使用本机恢复点？' : '覆盖当前账本？',
      (point ? point.label + '「' : '备份「') +
        next.name +
        '」包含 ' +
        next.records.length +
        ' 笔账单、' +
        Object.keys(next.budgets).length +
        ' 个月的预算。\n' + after +
        (this.data.points && this.data.points.length > 1 ? '本次恢复将替换两个合并前恢复点。' : '') +
        (shared ? '家庭账本的全体成员都能看到并编辑导入的账单、账户、备注和设置。'
          : app.sync.view().enabled ? '恢复后的账本也将同步到云端。' : ''),
      () => {
        let current
        try {
          if (point) current = app.storage.previous(point.tag)
        } catch (error) {
          return U.toast('无法读取恢复点，请重试')
        }
        if (app.book !== original || (point && (!current || current.tag !== point.tag))) {
          this.refreshPoint()
          return U.toast('账本已变化，请重新确认')
        }
        if (app.update(next, { restore: true })) {
          const latest = next.records.reduce((m, r) => (r.date > m ? r.date : m), '')
          app.month = (latest || app.today()).slice(0, 7)
          app.tab = 'ledger'
          wx.showModal({
            title: '恢复完成',
            content: '已恢复 ' + next.records.length + ' 笔账单',
            showCancel: false,
            success: U.back,
          })
        }
      },
      '覆盖恢复',
      true,
    )
  },
})
