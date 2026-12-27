const B = require('./book')

const Delta = require('./delta')
const Review = require('./review')
const sameBook = Delta.same

function validateSnapshot(remote) {
  B.check(remote && Number.isSafeInteger(remote.revision) && remote.revision >= 0, '云端版本无效')
  if (remote.revision === 0) {
    B.check(remote.book === null && remote.mutationId === null, '云端账本格式异常')
  } else {
    B.check(typeof remote.mutationId === 'string' && remote.mutationId.length > 0, '云端版本无效')
    B.validate(remote.book)
  }
  return remote
}

function synced(accountId, revision) {
  return { accountId, revision, dirty: false, pending: '', syncedAt: Date.now() }
}

// 同一编号的账单可能被两台设备分别编辑。只送差异笔数到界面，避免暴露备注和隐藏金额。
function compareBooks(local, remote) {
  const cloudRows = remote ? remote.records : []
  const index = B.indexById(cloudRows)
  let localOnly = 0, changed = 0
  for (const row of local.records) {
    if (!index[row.id]) localOnly++
    else if (!sameBook(row, index[row.id])) changed++
  }
  const fields = { name: '昵称', hide: '金额隐藏', categories: '分类', wallets: '支付方式', budgets: '预算', extras: '扩展设置' }
  const settings = remote ? Object.keys(fields).filter((key) => !sameBook(local[key], remote[key])) : []
  return {
    localOnly,
    remoteOnly: cloudRows.length - (local.records.length - localOnly),
    changed,
    settings: settings.map((key) => fields[key]).join('、'),
  }
}

// 每个同步实例只操作创建时绑定的账本。所有持久化都走 storage，页面不直接接触凭证或请求。
class LedgerSync {
  constructor(app, api) {
    this.app = app
    this.store = app.storage
    this.api = api
    this.clearConflict()
    this.problem = ''
    this.busy = false
    this.deferred = false
    this.generation = 0
  }

  clearConflict() {
    this.conflict = null
    this.pendingReview = null
  }

  offer(info, rows, remote, owner) {
    if (!Review.matches(this.pendingReview, this.conflict, info, owner, this.app.book, remote)) {
      this.pendingReview = Review.create(this.app.book, remote, owner, rows)
    }
    this.conflict = { ...info, reviewId: this.pendingReview.id }
  }

  // 确认框打开期间切换设备、账号或账本，都不能把旧选择套用到新版本上。
  approved(confirmed, info, owner, remote) {
    return !!(confirmed && this.conflict && this.conflict.reviewId === confirmed.reviewId &&
      Review.matches(this.pendingReview, confirmed, info, owner, this.app.book, remote))
  }

  reviewRows(confirmed) {
    const r = this.pendingReview
    if (!r || !confirmed || r.id !== confirmed.reviewId || this.app.book !== r.local ||
        this.app.demo || this.app.blocked || (this.app.sync && this.app.sync !== this)) return []
    try {
      const { tag, cloud } = this.store.metadata()
      return cloud && cloud.accountId === r.owner && confirmed.tag === tag ? r.rows : []
    } catch (e) {
      return []
    }
  }
  reviewDetail(confirmed, id) {
    B.check(this.reviewRows(confirmed).length, '账本已变化，请重新核对')
    return Review.detail(this.pendingReview, id)
  }

  view() {
    const { demo, blocked, book } = this.app
    let cloud = null
    if (!demo && !blocked) {
      try {
        cloud = this.store.metadata().cloud
      } catch (error) {
        return { label: '同步已暂停', reason: '无法读取本机状态，请重试' }
      }
    }
    let label = '本地账本'
    if (cloud) label = cloud.dirty ? '等待同步' : '已同步'
    if (this.deferred) label = '等待更新'
    if (this.problem) label = '同步已暂停'
    if (this.conflict) label = '待处理冲突'
    if (this.busy) label = '正在同步'
    const last = cloud && cloud.syncedAt ? new Date(cloud.syncedAt) : null
    let reason = ''
    if (!this.api.configured) reason = '请在已配置服务地址的微信小程序中使用云同步。'
    if (blocked) reason = '请先修复本地账本，避免覆盖原始记录。'
    if (demo) reason = '示例数据仅供体验，请退出示例账本后再开启。'
    return {
      label: demo ? '示例账本' : label,
      enabled: !!cloud,
      busy: this.busy,
      dirty: !!(cloud && cloud.dirty),
      reason,
      problem: this.problem,
      conflict: this.conflict,
      count: book.records.length,
      last: last
        ? B.date(last) + ' ' + B.pad(last.getHours()) + ':' + B.pad(last.getMinutes())
        : '',
    }
  }

  // 切换示例账本时废弃旧回调。已发出的个人写入下次可用 pending 确认。
  pause() {
    this.rerun = false
    this.generation++
    clearTimeout(this.timer)
    this.clearConflict()
    this.problem = ''
    this.deferred = false
  }

  changed() {
    if (this.app.demo || this.app.blocked) return
    // 冲突未处理时保留暂停状态。重新对比两端，不能直接把编辑后的账本送上去。
    const recheck = !!this.conflict
    clearTimeout(this.timer)
    // 连续记账只提交最后一次本地快照。保存本机的动作已经同步完成。
    this.timer = setTimeout(() => this.run({ retry: recheck }), 350)
  }

  async run({ enable = false, choice = '', confirmed = null, retry = false, reviewAll = false } = {}) {
    if (this.app.demo || this.app.blocked || this.app.deletingSpace || (this.app.sync && this.app.sync !== this)) return
    if (this.busy) {
      this.rerun = true
      return
    }
    clearTimeout(this.timer)
    let cloud
    try {
      cloud = this.store.metadata().cloud
    } catch (error) {
      this.problem = '无法读取本机同步状态'
      this.app.notifySync()
      return
    }
    if (!cloud && !enable && !this.deferred) return
    if (reviewAll && !(this.conflict && this.conflict.incompatible)) return
    const generation = this.generation
    this.busy = true
    this.problem = ''
    this.deferred = false
    this.app.notifySync()
    let refreshConflict = false
    try {
      const owner = await this.api.account(cloud ? cloud.accountId : (this.app.member && this.app.member.owner))
      if (this.generation === generation) {
        const meta = this.store.metadata()
        // 有本机修改时直接提交差异，版本落后才拉取并合并其他设备的修改。
        if (
          meta.cloud &&
          meta.cloud.dirty &&
          !meta.cloud.pending &&
          !this.conflict &&
          !retry &&
          !choice &&
          meta.cloud.accountId === owner
        ) {
          await this.upload(meta.cloud, meta.tag, generation)
        } else {
          await this.reconcile(owner, generation, choice, confirmed, reviewAll)
        }
      }
    } catch (error) {
      if (generation === this.generation) {
        if (this.app.space && (error.code === 'BOOK_ACCESS' || error.code === 'VIP_REQUIRED')) {
          const revoked = error.code === 'BOOK_ACCESS'
          this.app.space = { ...this.app.space, writable: false, revoked }
          if (revoked) {
            this.app.closeRevokedSpace(this.app.space.id)
            return
          }
        }
        this.problem = error.message || '同步失败，账本已保留在本机'
        // 另一台设备可能刚好提交，重新读取一次，避免循环重试。
        refreshConflict = error.status === 409 && !retry
      }
    } finally {
      this.busy = false
      if (generation === this.generation) this.app.notifySync()
    }
    if (generation !== this.generation) return
    if (this.rerun || refreshConflict) {
      this.rerun = false
      return this.run({ retry: refreshConflict })
    }
  }

  async reconcile(owner, generation, choice, confirmed, reviewAll) {
    const start = this.store.metadata().cloud
    // 自动项互相矛盾时可主动扩大核对范围。后续确认始终重读同一种快照。
    const full = !!(reviewAll || (this.conflict && this.conflict.reviewAll))
    if (!full && start && start.revision > 0 && !start.replace && this.api.changes) {
      B.check(start.accountId === owner && Number.isSafeInteger(start.revision), '本机同步状态异常')
      const patch = await this.api.changes(owner, start.revision)
      if (generation !== this.generation) return
      B.check(patch && patch.from === start.revision && typeof patch.reset === 'boolean' &&
        Number.isSafeInteger(patch.revision) && patch.revision >= 0, '云端同步版本异常')
      const meta = this.store.metadata()
      const state = meta.cloud
      B.check(state && state.accountId === owner && state.revision === start.revision, '账本已切换，请重试')
      if (!patch.reset && !state.replace) {
        B.check(patch.revision >= patch.from && typeof patch.mutationId === 'string' &&
          patch.mutationId.length > 0, '云端同步版本异常')
        if (patch.revision === start.revision) {
          B.check(Array.isArray(patch.upserts) && Array.isArray(patch.deletes) && Delta.empty(patch),
            '云端返回了未确认的变更')
          this.clearConflict()
          if (state.dirty) return this.upload(state, meta.tag, generation, false, true)
          this.store.setCloud(synced(owner, patch.revision))
          return
        }
        const base = state.dirty ? this.store.baseline() : this.app.book
        if (base) {
          const remote = Delta.apply(base, patch)
          const current = synced(owner, patch.revision)
          if (!state.dirty) return this.install(remote, current)
          // 上次可能已被服务器接收，但手机没收到回执。后续编辑以那次在途版本为准。
          const sent = state.pending && patch.firstMutationId === state.pending
          const ancestor = sent ? this.store.baseline(true) : base
          if (ancestor && this.mergeChanges(ancestor, remote, patch, current, meta.tag, choice, confirmed)) return
        }
      }
    }
    // 首次登录、整本恢复、变更历史不足，或合并后分类引用不完整，需要重新核对完整账本。
    const remote = validateSnapshot(await this.api.read(owner))
    if (generation !== this.generation) return
    const { tag, cloud } = this.store.metadata()
    const current = synced(owner, remote.revision)
    const local = this.app.book

    // 第一次连接时，没有存储索引才视为全新设备。用户清空过的账本也应保留。
    if (!tag) {
      if (remote.book) return this.install(remote.book, current)
      this.store.save(local, current)
      return
    }
    let state = cloud || { accountId: owner, revision: 0, dirty: true, pending: '' }
    B.check(
      state.accountId === owner &&
        Number.isSafeInteger(state.revision) &&
        state.revision >= 0 &&
        typeof state.dirty === 'boolean',
      '本机同步状态异常，已暂停同步',
    )

    // 网络超时并不代表提交失败。识别已提交的旧快照后，继续上传离线期间产生的修改。
    if (
      state.pending &&
      state.pending === remote.mutationId &&
      state.revision + 1 === remote.revision
    ) {
      state = { ...current, dirty: tag !== state.pending }
      this.store.setCloud(state)
    }

    if (remote.revision !== state.revision) {
      if (remote.book && sameBook(local, remote.book)) {
        this.store.setCloud(current)
        this.clearConflict()
        return
      }
      if (!state.dirty && remote.revision > state.revision)
        return this.install(remote.book, current)
      const info = { tag, revision: remote.revision, mutationId: remote.mutationId }
      const unchanged = this.approved(confirmed, info, owner, remote.book)
      if (unchanged && choice === 'remote' && remote.book)
        return this.install(remote.book, current, 'local')
      if (unchanged && remote.book && choice && typeof choice === 'object') {
        const { book } = Delta.compare(local, remote.book, choice)
        return this.applyMerge(book, remote.book, current, choice)
      }
      if (!unchanged || choice !== 'local') {
        if (!cloud) this.store.setCloud(state)
        const diff = compareBooks(local, remote.book)
        const rows = remote.book ? Delta.compare(local, remote.book).rows : []
        this.offer({
          ...info, count: remote.book ? remote.book.records.length : 0,
          available: !!remote.book, diff, reviewAll: full, rows: rows.length, settings: diff.settings ? 1 : 0,
          settingNames: diff.settings,
        }, rows, remote.book, owner)
        if (choice && !unchanged) this.problem = '账本已有变化，请核对最新差异后重新选择'
        return
      }
      if (remote.book) this.store.keepRemote(remote.book)
    } else if (!state.dirty) {
      this.store.setCloud(current)
      this.clearConflict()
      return
    }

    this.clearConflict()
    await this.upload({ ...state, revision: remote.revision }, tag, generation, remote.revision !== state.revision)
  }

  mergeChanges(base, remote, patch, current, tag, choice, confirmed) {
    const local = this.app.book
    const info = { incremental: true, tag, revision: patch.revision, mutationId: patch.mutationId }
    const pick = this.approved(confirmed, info, current.accountId, remote) ? choice : ''
    const { book, conflicts } = Delta.merge(base, local, remote, pick)
    const disputed = conflicts.count > 0 || conflicts.settings.length > 0
    if (disputed && !pick) {
      const diff = compareBooks(local, remote)
      const names = { name: '昵称', hide: '金额隐藏', categories: '分类', wallets: '支付方式',
        templates: '模板', rules: '周期账单', assets: '资产', movements: '账户变动', refunds: '退款', goal: '储蓄目标' }
      this.offer({
        ...info, count: remote.records.length, available: true, diff,
        automatic: diff.localOnly + diff.remoteOnly + diff.changed - conflicts.count,
        rows: conflicts.count, settings: conflicts.settings.length, examples: conflicts.examples,
        settingNames: [...new Set(conflicts.settings.map((k) => names[k] || k + ' 预算'))].join('、'),
      }, conflicts.rows, remote, current.accountId)
      if (choice) this.problem = '账本已有变化，请核对最新差异后重新选择'
      return true
    }
    // 没有可选冲突但两端的分类、退款等无法组合时，退回完整差异核对。
    if (!disputed) {
      try { B.validateBackup(book) } catch (error) { return false }
    }
    this.applyMerge(book, remote, current, disputed ? pick : '')
    return true
  }

  applyMerge(book, remote, current, pick) {
    try { B.validateBackup(book) } catch (error) {
      if (this.conflict && this.conflict.incremental) this.conflict = { ...this.conflict, incompatible: true }
      throw Error('所选账单与分类、支付方式或退款等设置不匹配，请调整选择。两端账本均未替换。')
    }
    if (!this.app.canReplaceBook()) {
      this.deferred = true
      return
    }
    const individual = pick && typeof pick === 'object'
    const keepCloud = pick === 'local'
    const keepLocal = individual ? 'mergeLocal' : pick === 'remote' ? 'local' : ''
    const dirty = !sameBook(book, remote)
    this.store.save(book, { ...current, dirty }, {
      keepLocal, keepCloud, keepBoth: !!individual, baseBook: dirty || individual || keepCloud ? remote : null,
    })
    this.app.book = book
    this.clearConflict()
    this.app.notifySync(true)
    if (dirty) this.rerun = true
  }

  async upload(state, tag, generation, forceFull = false, checked = false) {
    const base = !forceFull && !state.replace && state.revision > 0 && this.api.push && this.store.baseline()
    const patch = base ? Delta.diff(base, this.app.book) : null
    if (patch && Delta.empty(patch)) {
      // 离线编辑又撤回时仍需看一眼云端版本，避免漏掉另一台设备的修改。
      this.store.setCloud(synced(state.accountId, state.revision))
      if (!checked) this.rerun = true
      return
    }
    // 先持久化在途编号，再发请求。tag 恰好是这份不可变快照的唯一标识。
    this.store.setCloud({ ...state, pending: tag, dirty: true, replace: !patch })
    const header = { expectedRevision: state.revision, mutationId: tag }
    const receipt = patch
      ? await this.api.push(state.accountId, { ...header, ...patch })
      : await this.api.write(state.accountId, { ...header, book: this.app.book })
    if (generation !== this.generation) return
    B.check(
      receipt && receipt.revision === state.revision + 1 && receipt.mutationId === tag,
      '服务端未确认保存，请重试',
    )
    const meta = this.store.metadata()
    const changed = tag !== meta.tag
    const next = { ...synced(state.accountId, receipt.revision), dirty: changed }
    if (changed && meta.cloud.replace && patch) next.replace = true
    this.store.setCloud(next)
    if (changed) this.rerun = true
  }

  install(book, state, keepLocal = '') {
    // 用户正在填表时等待返回主页，防止旧表单无意覆盖刚下载的账单。
    if (!this.app.canReplaceBook()) {
      this.deferred = true
      return
    }
    this.store.save(book, state, { keepLocal })
    this.clearConflict()
    this.app.book = book
    this.app.notifySync(true)
  }

  async disconnect() {
    if (this.busy || this.app.demo || this.app.blocked) return
    try {
      this.store.setCloud(null)
      this.pause()
      this.busy = true
      this.app.notifySync()
      await this.api.logout()
    } catch (error) {
      this.problem = this.busy ? '本机同步已关闭，离线会话将在过期后失效。' : '关闭失败，请重试'
    } finally {
      this.busy = false
      this.app.notifySync()
    }
  }
}

module.exports = LedgerSync
