// 金额输入统一按元解析成分。算式中保留分数，直到最后一步才四舍五入。
const MAX = 9999999999
const LIMIT = 44
const operator = /[+\-×÷]/
const ending = /[+\-×÷]$/
const operand = /^\d{1,8}(\.\d{0,2})?$/

function parse(text) {
  if (typeof text !== 'string' || !operand.test(text)) throw Error('金额最多八位整数、两位小数')
  const [whole, part = ''] = text.split('.')
  return Number(whole) * 100 + Number((part + '00').slice(0, 2))
}

function normalize(s) {
  return s.replace(/\*/g, '×').replace(/\//g, '÷').replace(/−/g, '-')
}

function press(text, key) {
  if (key === 'del') return text.slice(0, -1)
  if (key === 'clear') return ''
  if (typeof key !== 'string' || key.length !== 1) return text
  key = normalize(key)
  if (operator.test(key)) {
    if (!text) return ''
    if (ending.test(text)) return text.slice(0, -1) + key
    const next = text.replace(/\.$/, '') + key
    return next.length <= LIMIT ? next : text
  }
  if (text.length >= LIMIT) return text
  const part = text.split(operator).pop()
  const next = key === '.' && !part ? '0.' : part === '0' && /^\d$/.test(key) ? key : part + key
  const result = text.slice(0, text.length - part.length) + next
  return operand.test(next) && result.length <= LIMIT ? result : text
}

// 微信运行环境无需支持 BigInt。交叉约分后仍超出安全整数范围时停止，避免静默记错金额。
function exact(n) {
  if (!Number.isSafeInteger(n)) throw Error('算式太复杂，请分步计算')
  return n
}
function gcd(a, b) {
  a = Math.abs(a)
  while (b) {
    const rest = a % b
    a = b
    b = rest
  }
  return a
}
function fraction(n, d) {
  const g = gcd(n, d)
  return { n: n / g, d: d / g }
}
function multiply(a, b) {
  const left = gcd(a.n, b.d)
  const right = gcd(b.n, a.d)
  return {
    n: exact((a.n / left) * (b.n / right)),
    d: exact((a.d / right) * (b.d / left)),
  }
}
function add(a, b) {
  const g = gcd(a.d, b.d)
  const n = exact(exact(a.n * (b.d / g)) + exact(b.n * (a.d / g)))
  return fraction(n, exact((a.d / g) * b.d))
}

function calculate(text) {
  if (typeof text !== 'string' || !text) throw Error('请填写大于零的金额')
  if (text.length > LIMIT) throw Error('算式过长')
  const parts = normalize(text).split(/([+\-×÷])/)
  if (!parts[parts.length - 1]) throw Error('请补全算式')
  let total = { n: 0, d: 1 }
  let term = { n: parse(parts[0]), d: 1 }
  for (let i = 1; i < parts.length; i += 2) {
    const op = parts[i]
    const v = parse(parts[i + 1])
    if (op === '+' || op === '-') {
      total = add(total, term)
      term = { n: op === '-' ? -v : v, d: 1 }
    } else {
      if (op === '÷' && !v) throw Error('除数不能为零')
      // term 的单位是分，乘数和除数是用户输入的原数值。
      term = multiply(term, op === '×' ? fraction(v, 100) : fraction(100, v))
    }
  }
  const { n, d } = add(total, term)
  const rest = Math.abs(n) % d
  const value = (Math.abs(n) - rest) / d + (rest >= d - rest ? 1 : 0)
  if (value > MAX) throw Error('金额超过上限')
  return n < 0 ? -value : value
}

function sum(text) {
  const value = calculate(text)
  if (value <= 0) throw Error('请填写大于零的金额')
  return value
}

function inputValid(text) {
  if (typeof text !== 'string' || text.length > LIMIT) return false
  if (!text) return true
  return text.replace(ending, '').split(operator).every((part) => operand.test(part))
}

module.exports = { parse, press, calculate, sum, inputValid }
