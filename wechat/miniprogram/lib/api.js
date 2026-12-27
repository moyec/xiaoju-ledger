const endpoint = require('./config')

function failure(message, status = 0, code = '') {
  const error = new Error(message)
  error.status = status
  error.code = code
  return error
}

function loginCode(wx) {
  return new Promise((resolve, reject) => {
    const failed = () => reject(failure('微信登录失败，请稍后重试'))
    wx.login({
      timeout: 8000,
      success: (r) => (r.code ? resolve(r.code) : failed()),
      fail: failed,
    })
  })
}

// 凭证只放在运行内存中。重启或会话失效时重新向微信取一次性 code。
function createApi(wx, base = endpoint(wx)) {
  let session = null
  let signingIn = null
  let generation = 0

  function request(method, path, data, token) {
    return new Promise((resolve, reject) => {
      const header = { 'content-type': 'application/json' }
      if (token) header.Authorization = 'Bearer ' + token
      wx.request({
        url: base + path,
        method,
        header,
        data,
        timeout: 12000,
        success(r) {
          if (r.statusCode >= 200 && r.statusCode < 300) return resolve(r.data)
          const message = r.data && r.data.message
          const fallback = r.statusCode === 502
            ? '云端服务暂时无法连接（502），请稍后重试'
            : '服务暂时不可用'
          reject(failure(typeof message === 'string' ? message : fallback, r.statusCode, r.data && r.data.code))
        },
        fail(error) {
          const reason = (error && error.errMsg) || ''
          if (/url not in domain list|不在合法域名/i.test(reason)) {
            return reject(failure('微信未允许访问此服务，请检查小程序的 request 合法域名'))
          }
          reject(failure('无法连接服务端，请检查网络或服务地址后重试'))
        },
      })
    })
  }

  async function account(expected) {
    if (!base) throw failure('当前版本尚未配置云同步服务')
    const attempt = generation
    if (!session) {
      // 同步与会员中心共用一个会话，避免并发 wx.login 让刚取到的一次性 code 失效。
      if (!signingIn) {
        signingIn = loginCode(wx).then((code) => request('POST', '/auth/wechat', { code }))
      }
      try {
        const login = await signingIn
        if (attempt !== generation) throw failure('微信连接已关闭')
        if (!login || typeof login.accountId !== 'string' || !login.accountId ||
            typeof login.token !== 'string' || !login.token) throw failure('登录响应无效，请稍后重试')
        session = login
      } finally {
        if (attempt === generation) signingIn = null
      }
    }
    // 重新登录可能切换了微信账户。即使请求只重试一次，也要先核对账本归属。
    if (expected && expected !== session.accountId) {
      session = null
      throw failure('微信账号已变化，已暂停同步。请切回原账号或关闭同步。', 401, 'ACCOUNT_MISMATCH')
    }
    return session.accountId
  }

  async function authorized(owner, method, data, path = '/ledger', freshCode = false) {
    const current = generation
    for (let attempt = 0; attempt < 2; attempt++) {
      await account(owner)
      if (current !== generation || !session) throw failure('微信连接已关闭')
      // 购买和订阅必须先确保应用会话可用，再单独向微信取码。401 重试也不用旧 code。
      const body = freshCode ? { ...data, code: await loginCode(wx) } : data
      if (current !== generation || !session) throw failure('微信连接已关闭')
      const token = session.token
      try {
        const response = await request(method, path, body, token)
        if (current !== generation) throw failure('微信连接已关闭')
        return response
      } catch (e) {
        if (current !== generation || e.status !== 401 || attempt === 1) throw e
        if (session && session.token === token) session = null
      }
    }
  }

  async function logout() {
    const previous = session
    generation++
    signingIn = null
    session = null
    if (previous) await request('DELETE', '/auth/session', undefined, previous.token)
  }

  function scoped(bookId = '', generation = 0) {
    const path = (route) => !bookId ? route : route +
      (route.includes('?') ? '&' : '?') + 'book=' + encodeURIComponent(bookId) +
      (generation ? '&generation=' + encodeURIComponent(generation) : '')
    return {
      configured: !!base,
      server: base,
      scoped,
      account,
      postWithCode: (owner, route, data) => authorized(owner, 'POST', data, route, true),
      plans() {
        if (!base) return Promise.reject(failure('预览环境未连接服务端'))
        return request('GET', '/vip/plans')
      },
      call: (owner, method, route, data) => authorized(owner, method, data, route),
      read: (owner) => authorized(owner, 'GET', undefined, path('/ledger')),
      write: (owner, change) => authorized(owner, 'PUT', change, path('/ledger')),
      changes: (owner, since) => authorized(owner, 'GET', undefined, path('/ledger/changes?since=' + since)),
      push: (owner, change) => authorized(owner, 'PUT', change, path('/ledger/changes')),
      logout,
    }
  }
  return scoped()
}

module.exports = createApi
