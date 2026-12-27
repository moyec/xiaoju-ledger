const B = require('./book')
// 沿用原索引和分块格式。云端版号、最近删除、恢复点与账本在同一次索引写入中生效。
const MAIN_KEY = 'orange.ledger.1'
const CHUNK = 160000
const DAY = 86400000
const KEEP_DAYS = 30
const MAX_RECENT = 100

function active(head) {
  return head && typeof head.tag === 'string' && head.tag.length > 0 &&
    Number.isInteger(head.n) && head.n > 0 && head.n < 100
}

function retained(items, now = Date.now()) {
  if (!Array.isArray(items)) return []
  return items.filter((e) => e && e.record && e.at + KEEP_DAYS * DAY > now).slice(0, MAX_RECENT)
}

function updateRecent(items, data, removed, remap) {
  let recent = retained(items)
  // 删除自建项时同时迁移本机回收记录，恢复单笔账单不会再带回已删除的分类或支付方式。
  if (remap && remap.target) {
    const field = remap.payment ? 'method' : 'cat'
    const match = remap.payment ? 'wallet' : 'category'
    const target = (remap.payment ? data.wallets : data.categories).find((v) => v.id === remap.target)
    B.check(target, '找不到关联记录的替代项')
    recent = recent.map((item) => item.record[field] !== remap.id ? item :
      { ...item, record: { ...item.record, [field]: target.id }, [match]: target })
  }
  if (removed) {
    recent = [removed, ...recent.filter((e) => e.record.id !== removed.record.id)].slice(0, MAX_RECENT)
  }
  // 其他设备或整本恢复也可能带回同一条账单，避免再次恢复造成重复。
  if (!recent.length) return recent
  const ids = new Set(data.records.map((r) => r.id))
  return recent.filter((e) => !ids.has(e.record.id))
}

function checkpoint(head, source, count) {
  // 只记录数据位置，不保存旧账号、同步版本或更早的恢复点。
  return { tag: head.tag, n: head.n, size: head.size, source, count, at: Date.now() }
}

function reference(head) {
  return { tag: head.tag, n: head.n, size: head.size }
}

function createStorage(api, endpoint = '', namespace = '') {
  // 主账本保留原索引。其他账本的分块、最近删除和恢复点均按微信账户和账本隔离。
  const HEAD = namespace ? 'orange.space.' + namespace : MAIN_KEY
  const read = (k) => api.getStorageSync(k)
  const key = (tag, i) => HEAD + '.' + tag + '.' + i
  function clean(head) {
    if (!active(head)) return
    for (let i = 0; i < head.n; i++) {
      try {
        api.removeStorageSync(key(head.tag, i))
      } catch (e) {
        /* 未引用的旧块不会替代当前账本。 */
      }
    }
  }
  // 基准和在途版本只引用现有数据块。索引原子切换完成后，才清理不再被任何用途引用的版本。
  function release(old, next) {
    if (!old) return
    const refs = (head) => [head, head.previous, head.previousCloud, head.base, head.flight].filter(active)
    const keep = new Set(refs(next).map((h) => h.tag))
    for (const h of refs(old)) {
      if (!keep.has(h.tag)) clean(h)
      keep.add(h.tag)
    }
  }
  function commit(old, next) {
    api.setStorageSync(HEAD, next)
    release(old, next)
  }
  function readBook(head) {
    B.check(active(head), '账本索引异常')
    let raw = ''
    for (let i = 0; i < head.n; i++) {
      const part = read(key(head.tag, i))
      B.check(typeof part === 'string' && part.length > 0, '账本缺少数据，请恢复备份')
      raw += part
    }
    B.check(raw.length === head.size)
    return B.validate(JSON.parse(raw))
  }
  function load() {
    const head = read(HEAD)
    if (head === '' || head == null) return B.empty()
    const book = readBook(head)
    if (Array.isArray(head.recent)) {
      const recent = retained(head.recent)
      if (recent.length !== head.recent.length) {
        // 清理过期记录失败也不应阻止有效账本的读取。
        try { api.setStorageSync(HEAD, { ...head, recent }) } catch (e) { /* 下次写入时清理 */ }
      }
    }
    return book
  }

  // 数据块完成后才切换索引。写入或切换失败时只删除本次创建的块。
  function writeBook(data, commit) {
    const raw = JSON.stringify(B.validate(data))
    const head = { tag: B.id(), n: 0, size: raw.length }
    try {
      for (let start = 0; start < raw.length; ) {
        let end = Math.min(raw.length, start + CHUNK)
        if (/[\uD800-\uDBFF]/.test(raw.charAt(end - 1))) end--
        api.setStorageSync(key(head.tag, head.n), raw.slice(start, end))
        head.n++
        start = end
      }
      commit(head)
    } catch (err) {
      clean(head)
      throw Error('保存失败，请检查本机存储空间后重试')
    }
  }

  // 更换服务地址时保留本地账本，重新征得同步授权。
  function bindCloud(cloud) {
    return cloud ? { ...cloud, endpoint } : null
  }
  function metadata() {
    const head = read(HEAD)
    const cloud = head && head.cloud
    return { tag: (head && head.tag) || '', cloud: cloud && cloud.endpoint === endpoint ? cloud : null }
  }
  function setCloud(cloud) {
    const head = read(HEAD)
    B.check(active(head), '本地账本不存在')
    const next = { ...head, cloud: bindCloud(cloud) }
    delete next.base
    delete next.flight
    if (cloud && cloud.dirty) {
      const old = head.cloud
      if (old && old.accountId === cloud.accountId && old.endpoint === endpoint) {
        if (old.revision === cloud.revision && active(head.base)) next.base = head.base
        // 上传期间又有修改，回执确认的在途版本成为下一笔修改的基准。
        if (old.pending && old.revision + 1 === cloud.revision && active(head.flight)) next.base = head.flight
      }
      if (cloud.pending === head.tag) next.flight = reference(head)
      else if (cloud.pending && active(head.flight) && head.flight.tag === cloud.pending) next.flight = head.flight
    }
    commit(head, next)
  }
  function baseline(inFlight = false) {
    const head = read(HEAD)
    const ref = head && (inFlight ? head.flight : head.base)
    return active(ref) ? readBook(ref) : null
  }
  function save(data, cloud, options = {}) {
    const old = read(HEAD)
    const replacing = options.keepLocal && active(old)
    if (options.keepBoth) B.check(replacing && options.baseBook, '无法保留合并前的两个版本')
    if (options.keepCloud) B.check(options.baseBook, '无法保留合并前的云端版本')
    const previous = replacing
      ? checkpoint(old, options.keepLocal, readBook(old).records.length)
      : old && old.previous
    const recent = updateRecent(old && old.recent, data, options.removed, options.remap)
    function saveCurrent(base) {
      writeBook(data, (head) => {
        if (options.keepCloud) head.previous = checkpoint(base, 'cloud', options.baseBook.records.length)
        else if (active(previous)) head.previous = previous
        // 逐笔选择时两端都可能丢掉部分修改，复用云端基准的数据块保留一对恢复点。
        if (options.keepBoth) head.previousCloud = checkpoint(base, 'mergeCloud', options.baseBook.records.length)
        else if (!replacing && !options.keepCloud && old && active(old.previousCloud)) head.previousCloud = old.previousCloud
        if (recent.length) head.recent = recent
        if (cloud !== undefined) head.cloud = bindCloud(cloud)
        else if (old && old.cloud) {
          head.cloud = { ...old.cloud, dirty: true }
          if (options.keepLocal === 'import') head.cloud.replace = true
          if (active(old.flight)) head.flight = old.flight
          if (!head.cloud.replace) {
            if (active(old.base)) head.base = old.base
            else if (!old.cloud.dirty && old.cloud.revision > 0) head.base = reference(old)
          }
        }
        if (base && cloud && cloud.dirty) head.base = reference(base)
        commit(old, head)
      })
    }
    // 合并另一台设备的修改时，新云端基准与合并后的工作副本必须一起生效。
    if (options.baseBook) writeBook(options.baseBook, saveCurrent)
    else saveCurrent()
  }

  function recent() {
    const head = read(HEAD)
    return retained(head && head.recent)
  }
  function forget(id) {
    const head = read(HEAD)
    B.check(active(head), '请先恢复本机账本')
    const items = retained(head.recent)
    const remaining = id ? items.filter((e) => e.record.id !== id) : []
    api.setStorageSync(HEAD, { ...head, recent: remaining })
  }

  // 用户选择保留本机时，先将即将被覆盖的云端内容写入本机。写不下就停止上传。
  function keepRemote(book) {
    const head = read(HEAD)
    B.check(active(head), '本机账本不可用')
    writeBook(book, (saved) => {
      const previous = checkpoint(saved, 'cloud', book.records.length)
      const next = { ...head, previous }
      delete next.previousCloud
      commit(head, next)
    })
  }
  function points() {
    const head = read(HEAD)
    return head ? [head.previous, head.previousCloud].filter((p) => active(p) && p.tag !== head.tag) : []
  }
  function previous(tag) {
    return points().find((p) => !tag || p.tag === tag) || null
  }
  function readPrevious(tag) {
    const saved = previous(tag)
    B.check(saved && saved.tag === tag, '恢复点已变化，请重新查看')
    return readBook(saved)
  }
  function clearPrevious(tag) {
    const head = read(HEAD)
    const field = head && head.previous && head.previous.tag === tag ? 'previous' : 'previousCloud'
    B.check(head && active(head[field]) && head[field].tag === tag && tag !== head.tag, '恢复点已变化')
    const current = { ...head }
    delete current[field]
    commit(head, current)
  }

  // 只清理已经同步的附加账本。离线编辑留在原账号和原版本的隔离区，禁止并入日常或恢复后的账本。
  function discardSyncedSpace() {
    if (!namespace) return false
    const head = read(HEAD)
    if (!active(head) || !head.cloud || head.cloud.dirty || head.cloud.pending) return false
    api.removeStorageSync(HEAD)
    release(head, {})
    return true
  }

  return { load, save, metadata, setCloud, baseline, recent, forget, keepRemote, points, previous, readPrevious,
    clearPrevious, discardSyncedSpace }
}
module.exports = createStorage
module.exports.updateRecent = updateRecent
module.exports.retention = { days: KEEP_DAYS, max: MAX_RECENT, day: DAY }
