const B = require('./book')
const Calc = require('./calculator')
const Prefs = require('./entry-settings')

// 历史月份沿用今天的日号，短月取最后一天。日历明确点选的日期优先。
function entryDate(month, today, picked) {
  if (B.validDate(picked)) return picked
  if (!B.validMonth(month) || month >= today.slice(0, 7)) return today
  return month + '-' + B.pad(Math.min(Number(today.slice(-2)), B.days(month)))
}

function minute(r) {
  const [y, m, d] = r.date.split('-').map(Number)
  const [h, min] = r.time.split(':').map(Number)
  return Date.UTC(y, m - 1, d, h, min) / 60000
}
function duplicate(rows, row) {
  const at = minute(row)
  return rows.find((r) => r.id !== row.id && r.kind === row.kind && r.cat === row.cat &&
    r.value === row.value && Math.abs(minute(r) - at) <= 2)
}
// 仅提醒，用户可以继续保存真实的重复消费。判断和提示都不依赖备注、支付方式。
function checkDuplicate(app, row, save, cancel) {
  const original = app.book
  if (!duplicate(original.records, row)) return save()
  let answered = false
  wx.showModal({
    title: '可能重复记账',
    content: '账本里已有一笔时间相差不超过 2 分钟、收支类型、分类和金额都相同的账单。还要保存吗？',
    confirmText: '仍然保存', cancelText: '再检查', confirmColor: '#a05a0d',
    success: (res) => {
      if (answered) return
      answered = true
      if (!res.confirm) return cancel()
      if (original === app.book) return save()
      cancel()
      wx.showToast({ title: '账本已更新，请重新核对', icon: 'none' })
    },
    fail: () => {
      if (!answered) cancel()
      answered = true
    },
  })
}
function sameRecord(a, b) {
  return !!a && !!b && ['id', 'kind', 'cat', 'method', 'value', 'date', 'time', 'note'].every((k) => a[k] === b[k])
}

function preview(text) {
  if (!/[+\-×÷]/.test(text)) return ''
  if (/[+\-×÷]$/.test(text)) return '继续输入金额'
  try {
    return '= ¥' + B.money(Calc.calculate(text))
  } catch (e) {
    return e.message
  }
}

// 编辑、复制、模板和空白表单分开暂存，避免互相覆盖。仅保存输入，不改账本版本。
function slot(options) {
  if (options.id) return 'edit:' + options.id
  if (options.template) return 'template:' + options.template
  if (options.copy) return 'copy:' + options.copy
  return 'new'
}
function form(data) {
  const { amount, kind, cat, date, time, note, wallets, wallet } = data
  return { amount, kind, cat, date, time, note, method: wallets[wallet].id }
}
function valid(d) {
  return d && ['out', 'in'].includes(d.kind) && typeof d.cat === 'string' &&
    typeof d.method === 'string' && typeof d.note === 'string' && d.note.length <= 80 &&
    B.validDate(d.date) && typeof d.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(d.time) &&
    Calc.inputValid(d.amount)
}
function drafts(app) {
  const list = Prefs.read(app, 'drafts')
  return Array.isArray(list) ? list.filter((d) => d && typeof d.key === 'string' && valid(d.form)) : []
}
function draft(app, key) {
  return drafts(app).find((d) => d.key === key)
}
function saveDraft(app, key, value, original) {
  const list = drafts(app)
  const others = list.filter((d) => d.key !== key)
  if (value) {
    if (!valid(value)) return false
    others.unshift({ key, form: value, original: original || null })
  } else if (others.length === list.length) return true
  // 始终保留未完成的普通记账，另外只保留最近 20 份有来源的输入。
  const next = others.filter((d) => d.key === 'new').concat(others.filter((d) => d.key !== 'new').slice(0, 20))
  return Prefs.write(app, 'drafts', next.length ? next : null)
}

module.exports = { entryDate, duplicate, checkDuplicate, sameRecord, preview, slot, form, draft, saveDraft }
