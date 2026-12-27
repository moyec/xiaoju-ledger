const B = require('./book')
const U = require('./ui')
const { retention } = require('./storage')

// 最近删除只保存在本机索引里。账本、导出文件和同步请求沿用 V1 格式。
function remove(app, record) {
  const { categories, wallets } = app.book
  const removed = {
    at: Date.now(),
    record,
    category: categories.find((c) => c.id === record.cat),
    wallet: wallets.find((w) => w.id === record.method),
  }
  return app.update((book) => {
    const i = book.records.findIndex((r) => r.id === record.id)
    B.check(i >= 0, '这笔账单已删除')
    removed.position = i
    if (book.extras) {
      removed.refunds = book.extras.refunds.filter((r) => r.record === record.id)
      book.extras.refunds = book.extras.refunds.filter((r) => r.record !== record.id)
    }
    book.records.splice(i, 1)
  }, { removed })
}

function recent(app) {
  return app.demo ? app.demoRecent || [] : app.storage.recent()
}

function forget(app, id) {
  if (!app.demo) return app.storage.forget(id)
  app.demoRecent = id ? recent(app).filter((e) => e.record.id !== id) : []
}

function restore(app, id) {
  if (app.blocked && !app.demo) return false
  return app.update((book) => {
    const saved = recent(app).find((e) => e.record.id === id)
    B.check(saved, '这笔账单已过期或已恢复')
    const { record, category, wallet } = saved
    B.check(!book.records.some((r) => r.id === id), '账单已经存在')
    // 换过整本备份后，原来的自定义分类可能不存在。仅补回历史引用，不改变默认选项。
    const current = book.categories.find((c) => c.id === record.cat)
    B.check(!current || current.kind === record.kind, '当前分类不兼容，已保留删除记录')
    if (!current) book.categories.push({ ...category, enabled: false })
    if (!book.wallets.some((w) => w.id === record.method)) {
      book.wallets.push({ ...wallet, enabled: false })
    }
    // 同一分钟内可能有多笔账单，撤销时尽量保留原有顺序。
    const index = Number.isInteger(saved.position) ? saved.position : 0
    book.records.splice(Math.min(index, book.records.length), 0, record)
    if (saved.refunds && saved.refunds.length) {
      require('./extras').edit(book).refunds.push(...saved.refunds)
    }
  })
}

function describe(entry, hide) {
  const { record: r, category, at } = entry
  const days = Math.ceil((at + retention.days * retention.day - Date.now()) / retention.day)
  return {
    id: r.id,
    icon: category.icon,
    title: r.note || category.name,
    when: r.date + ' ' + r.time,
    income: r.kind === 'in',
    value: hide ? '••••' : (r.kind === 'in' ? '+' : '−') + B.money(r.value),
    left: days <= 1 ? '不足 1 天' : '剩 ' + days + ' 天',
  }
}

// 删除可能从明细、日历或分类搜索返回。只在返回的页面显示一次快捷撤销。
function undoBar() {
  return {
    showUndo() {
      const app = getApp()
      this.dismissUndo()
      if (!app.undoId || (app.blocked && !app.demo)) return
      this.setData({ undoId: app.undoId })
      app.undoId = ''
      this.undoTimer = setTimeout(() => this.dismissUndo(), 6000)
    },
    dismissUndo() {
      clearTimeout(this.undoTimer)
      if (this.data.undoId) this.setData({ undoId: '' })
    },
    undo() {
      if (this.data.undoId && restore(getApp(), this.data.undoId)) {
        this.refresh()
        U.toast('已恢复账单')
      }
      this.dismissUndo()
    },
    onHide() { this.dismissUndo() },
    onUnload() { clearTimeout(this.undoTimer) },
  }
}
module.exports = { remove, restore, recent, forget, describe, undoBar, retention }
