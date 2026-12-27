const test = require('node:test')
const assert = require('node:assert/strict')
const B = require('../miniprogram/lib/book')
const X = require('../miniprogram/lib/extras')
const Search = require('../miniprogram/lib/search')

function setup(hidden = false) {
  const book = B.empty()
  const row = { kind: 'out', value: 1870, note: 'Cafe', cat: 'coffee', method: 'p1', time: '13:00' }
  book.records = [
    { ...row, id: 'full', date: '2025-12-31' },
    { ...row, id: 'partial', date: '2026-01-01' },
    { ...row, id: 'other', date: '2026-02-03', cat: 'food', method: 'p2', note: '茶' },
    { ...row, id: 'third', date: '2026-01-01', time: '15:00' },
    { ...row, id: 'income', date: '2026-01-01', note: '报销', kind: 'in', cat: 'misc', time: '12:00' },
  ]
  book.hide = hidden
  book.wallets[1].enabled = false
  X.edit(book).refunds = [
    { id: 'ref1', record: 'full', date: '2026-01-02', value: 1870, note: '' },
    { id: 'ref2', record: 'partial', date: '2026-02-09', value: 1800, note: '' },
  ]
  const before = structuredClone(book)
  const index = Search.prepare(B.validateBackup(book))
  const find = (q) => Search.filter(index, q, '2026-01')
  const ids = (q) => find(q).map((v) => v.id)
  return { book, before, find, ids }
}

test('跨月跨年按日期时间倒序，区间包含两端，组合分类、收支、关键字和停用支付方式', () => {
  const { book, before, find, ids } = setup()
  assert.deepEqual(ids({}), ['third', 'partial', 'income'])
  assert.deepEqual(ids({ scope: 'all' }), ['other', 'third', 'partial', 'income', 'full'])
  const q = { scope: 'range', start: '2025-12-31', end: '2026-01-01', keyword: ' caFE ', kind: 'out', cat: 'coffee', method: 'p1' }
  assert.deepEqual(ids(q), ['third', 'partial', 'full'])
  assert.deepEqual(ids({ ...q, maximum: '0' }), ['full'])
  assert.deepEqual(ids({ ...q, minimum: '.7', maximum: '0.70' }), ['partial'])
  assert.deepEqual(ids({ ...q, method: 'p2' }), [])
  assert.deepEqual(ids({ scope: 'all', keyword: '支付宝' }), ['third','partial','income','full'])
  assert.deepEqual(ids({ keyword:'0.70' }), ['partial'])
  assert.equal(B.aggregate(find(q)).out, 1940)
  assert.deepEqual(book, before)
})

test('金额隐藏时不按数值或区间推断金额，不返回可显示的金额', () => {
  const { ids, find, book } = setup(true)
  assert.deepEqual(ids({ keyword:'18.70' }), [])
  assert.deepEqual(ids({ minimum: '555', maximum: '0' }), ['third', 'partial', 'income'])
  assert.deepEqual(ids({ keyword: '咖啡', scope: 'all' }), ['third', 'partial', 'full'])
  assert.equal(JSON.stringify(B.describe(book, find({}))).includes('18.70'), false)
})

test('拒绝颠倒的日期和金额范围、非法日期和超精度金额', () => {
  const { find } = setup()
  for (const q of [
    {scope: 'range', start: '2025-11-31', end: '2026-01-01'},
    {scope: 'range', start: '2026-01-02', end: '2026-01-01'},
    {scope: 'range', start: '2026-01-01'},
    {minimum:'5.00', maximum:'4.99'}, {minimum:'-1'}, {maximum:'22.001'}, {minimum:'1e2'},
  ]) assert.throws(() => find(q))
  assert.deepEqual(Search.monthRange('2024-02'), { start: '2024-02-01', end: '2024-02-29' })
})

test('多年 5001 笔记录分批送往视图层，在页间和详情返回时维持位置，重新筛选回到第一页', (t) => {
  const app = { book:B.empty(), today:()=> '2026-12-16', month:'2026-12' }
  const route = require.resolve('../miniprogram/pages/find/index')
  const first = {kind:'out',value:9999999999,cat:'food',method:'p0',date:'2026-12-12',time:'12:00',note:'橘'.repeat(80)}
  app.book.records=Array.from({length:5001},(_,i)=>({
    ...first,id:'row'+i,date: i%2 ? '2025-08-01' : '2026-12-12',
  }))
  let page
  global.getApp=()=>app
  global.Page=(spec)=>{page={...spec,setData(patch){Object.assign(this.data,patch)}}}
  global.wx={getWindowInfo:()=>({windowWidth:390,windowHeight:844}),pageScrollTo(){}}
  t.after(()=>{delete global.Page;delete global.wx;delete global.getApp;delete require.cache[route]})
  require(route)
  page.onLoad({})
  page.onShow()
  page.scopeChanged({currentTarget:{dataset:{id:'all'}}})
  assert.equal(page.data.total,5001)
  assert.equal(page.data.resultPages,26)
  const ids=new Set()
  for(let i=1;i<=26;i++){
    assert.equal(page.data.resultPage,i)
    assert.equal(page.data.groups.flatMap((v)=>v.rows).length,i===26?1:40)
    for(let times=0;times<6;times++)page.onReachBottom()
    const rows=page.data.groups.flatMap((v)=>v.rows)
    assert.equal(rows.length,i===26?1:200)
    assert.equal(page.data.more,false)
    assert.ok(Buffer.byteLength(JSON.stringify(page.data))<200000)
    for(const row of rows)ids.add(row.id)
    page.onShow()
    assert.equal(page.data.resultPage,i)
    assert.equal(page.data.groups.flatMap((v)=>v.rows).length,rows.length)
    page.turn({currentTarget:{dataset:{step:1}}})
  }
  assert.equal(ids.size,5001)
  page.clear()
  assert.equal(page.data.resultPage,1)
  assert.equal(page.data.total,2501)
})
