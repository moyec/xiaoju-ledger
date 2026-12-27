const B = require('./book')
const X = require('./extras')
const F = require('./finance')

const outfits = [
  ['auto', '跟随心情', 'diary', '免费'],
  ['diary', '记账小橘', 'diary', '免费'],
  ['fish', '薄荷小鱼', 'fish', '连续 7 天'],
  ['flower', '樱花手账', 'flower', '连续 30 天'],
  ['sleep', '晚安星星', 'sleep', '会员'],
  ['crown', '金色皇冠', 'crown', '会员'],
].map(([id, name, art, hint]) => ({ id, name, art, hint }))
const themes = [
  ['orange', '暖橘', '#ffcf52'], ['mint', '薄荷', '#8bdbc2'],
  ['rose', '樱花', '#ffb6bb'], ['lilac', '星夜', '#bca5ec'],
].map(([id, name, color]) => ({ id, name, color }))

function progress(book, today) {
  const dates = Array.from(new Set(book.records.filter((r) => r.date <= today).map((r) => r.date))).sort()
  let streak = 0, best = 0, last = ''
  for (const date of dates) {
    streak = last && X.day(last) === date ? streak + 1 : 1
    best = Math.max(streak, best)
    last = date
  }
  if (last !== today && last !== X.day(today, -1)) streak = 0
  const current = today.slice(0, 7)
  const budget = book.budgets[current]
  const month = B.aggregate(B.inMonth(book, current))
  const saved = Math.max(0, F.balance(book, today).net)
  const goal = X.get(book).goal
  const fill = goal ? Math.min(100, Math.floor(saved * 100 / goal)) : 0
  let mood = 'diary', message = '今天也记得很认真'
  if (!dates.length) { message = '一起记下第一笔吧' }
  else if (last !== today) { mood = 'sleep'; message = '记下今天的第一笔，叫醒小橘' }
  else if (streak >= 7) { mood = 'fish'; message = '连续记账 ' + streak + ' 天，奖励一条小鱼' }
  else if (book.records.filter((r) => r.date === today).length === 1) { mood = 'logo'; message = '今天的第一笔，记好啦' }
  if (budget && month.out * 5 >= budget.total * 4) {
    mood = 'pig'
    message = month.out >= budget.total ? '本月预算已用完' : '本月预算已用到八成啦'
  }
  if (fill === 100) { mood = 'crown'; message = '储蓄目标达成，和小橘一起庆祝' }
  return { days: dates.length, streak, best, mood, message, goal, saved, fill, last }
}
function key(app) {
  return 'orange.kitten.' + (app.space ? app.space.id : 'home')
}
function read(app, api) {
  if (app.demo) return app.demoLook || {}
  try { return api.getStorageSync(key(app)) || {} } catch (e) { return {} }
}
function set(app, api, patch) {
  const value = { ...read(app, api), ...patch }
  if (app.demo) app.demoLook = value
  else api.setStorageSync(key(app), value)
}
function view(app, api) {
  const stats = progress(app.book, app.today())
  const old = read(app, api)
  // 达成连续天数后在本机永久保留奖励，补记与删除不会让已领取的装扮消失。
  const best = Math.max(stats.best, old.best || 0)
  if (best > (old.best || 0)) {
    try { set(app, api, { best }) } catch (e) {}
  }
  const paid = app.hasVip()
  const closet = outfits.map((item) => ({
    ...item, unlocked: item.hint === '免费' || paid || (item.id === 'fish' && best >= 7) ||
      (item.id === 'flower' && best >= 30),
  }))
  const selected = closet.find((item) => item.id === old.outfit && item.unlocked) || closet[0]
  const theme = paid && themes.some((v) => v.id === old.theme) ? old.theme : 'orange'
  const badges = [
    ['diary', '第一笔', stats.days > 0],
    ['fish', '连续 7 天', best >= 7],
    ['flower', '连续 30 天', best >= 30],
    ['receipt', '百笔账单', app.book.records.length >= 100],
    ['pig', '预算管家', Object.keys(app.book.budgets).length > 0],
    ['crown', '目标达成', stats.fill === 100],
  ].map(([art, name, earned]) => ({ art, name, earned }))
  return { ...stats, best, badges, closet, themes, theme, outfit: selected.id, paid,
    art: selected.id === 'auto' ? stats.mood : selected.art }
}
module.exports = { themes, outfits, progress, view, read, set }
