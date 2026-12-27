// 原生 WXML 离线预览回归。所有用户、账单、回复与服务响应均由本测试临时构造。
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')

async function run() {
  const browser = await chromium.launch({ channel:'chrome', headless:true })
  const dir = process.env.XJ_PREVIEW_DIR
  const file = pathToFileURL(resolve(__dirname, '../../小橘记一笔-功能预览.html')).href
  const errors = []
  const p = await browser.newPage({
    isMobile:true, hasTouch:true, deviceScaleFactor:2, viewport:{width:390,height:844},
  })
  p.setDefaultTimeout(4200)
  p.on('pageerror',(e)=>errors.push(e.message))
  await p.route(/^https?:/,route=>{errors.push('意外网络请求');return route.abort()})
  const el = (s) => p.locator(s)
  const tap = (s) => el(s).tap()
  const text = (s) => el(s).innerText()
  const count = (s) => el(s).count()
  const tab = (id) => tap('.tab[data-id="' + id + '"]')
  const menu = (id) => tap('.menu-item[data-key="' + id + '"]')
  const key = (k) => tap('.key[data-key="' + k + '"]')
  const type = async (s) => { for (const c of s) await key(c) }
  const cancel = () => tap('#popup button:first-child')
  const ok = () => tap('#popup .confirm')
  const back = () => tap('.back-hit')
  const book = () => p.evaluate(()=>getApp().book)
  const data = () => p.evaluate(()=>current().data)
  const top = () => p.evaluate(()=>{scroller.scrollTop=0})
  const shot = async (name) => {
    await p.evaluate(async()=>{await Promise.all([...document.querySelectorAll('#scroll img')].map((img)=>img.decode()))})
    if (dir) await p.screenshot({path:resolve(dir, name+'.png')})
  }
  const setClock = async () => {
    await p.addStyleTag({content:'#toast{opacity:0}'})
    await p.evaluate(()=>{
      const app = getApp()
      app.today = ()=>'2026-12-31'
      app.time = ()=>'13:26'
      app.month = '2026-12'
    })
  }
  const widths = [[320,568],[360,720],[375,667],[430,932],[390,844]]
  const inspect = async (label, checkEntry = false) => {
    for (const [width,height] of widths) {
      await p.setViewportSize({width,height})
      await p.waitForFunction((width)=>dims.windowWidth===width,width)
      await p.evaluate(()=>new Promise(requestAnimationFrame))
      const bounds = await p.evaluate((entry)=>{
        const rect = (s)=>document.querySelector(s).getBoundingClientRect()
        const bad = []
        if (scroller.scrollWidth > scroller.clientWidth + 1) bad.push('内容超宽')
        for(const v of document.querySelectorAll('.option,.key,.filter,.pick,.answer,.review-diff,.pref-value,.review-detail,.review-settings,.nav-title')) {
          const r = v.getBoundingClientRect()
          if(r.left< -1||r.right>innerWidth+1)bad.push(v.className)
        }
        if (entry) {
          if(rect('.category-scroll').bottom>rect('.note').top+1)bad.push('键盘遮住分类区域')
          if(rect('.finish').bottom>=innerHeight)bad.push('键盘超高')
          if(rect('.amount').top<rect('.kinds').bottom-1)bad.push('金额与标签重叠')
          if(document.querySelector('.expression') &&
             (rect('.answer').bottom>rect('.category-scroll').top+1||rect('.expression').top<rect('.kinds').bottom-1))
            bad.push('算式超出显示区域')
          if(document.querySelector('.today-link')&&rect('.today-link').right>rect('.nav-title').left)bad.push('今天按钮挡住标题')
          for (const n of document.querySelectorAll('.option')) if(n.scrollWidth>n.clientWidth+1)bad.push('日期或支付选项超宽')
        }
        return bad
      },checkEntry)
      assert.deepEqual(bounds,[],label+' '+width+' '+bounds.join(','))
      if(width===320)await shot(label+'-320')
    }
  }
  try {
    await p.goto(file+'#about')
    await setClock()
    await back()
    await menu('wallet')
    await el('.pref-choice select').selectOption('3')
    assert.match(await text('.pref-value'),/固定 · 支付宝/)
    assert.equal((await data()).first,'p1')
    await inspect('wallet')
    await top()
    await shot('wallet')
    await back()
    await menu('grid')
    await tap('.edit-link[data-id="coffee"]')
    await tap('.pin-choice')
    assert.match(await text('.pin-choice'),/取消置顶/)
    await back()
    await back()
    await tab('ledger')
    await el('.hero-top input[type=month]').fill('2024-02')
    await tab('plus')
    assert.equal((await data()).date,'2024-02-29')
    assert.equal((await data()).wallet,1)
    assert.equal((await data()).cat,'coffee')
    assert.match(await text('.category.selected'),/置顶/)
    await tap('.today-link')
    assert.equal((await data()).date,'2026-12-31')
    await el('.when input[type=date]').fill('2024-02-29')
    await el('.category[data-id=food]').dispatchEvent('contextmenu')
    assert.equal(await count('.pinned'),2)
    await el('.category[data-id=food]').dispatchEvent('contextmenu')
    await type('18×2+12÷3-5')
    assert.match(await text('.answer'),/35.00/)
    await el('.note input').fill('和朋友喝咖啡')
    await inspect('calculation',true)
    await shot('calculation')
    await p.reload()
    await setClock()
    await back()
    await tab('ledger')
    await tab('plus')
    assert.match(await text('#popup'),/继续填写草稿/)
    assert.doesNotMatch(await text('#popup'),/朋友|35\.00/)
    await shot('draft')
    await ok()
    assert.equal((await data()).amount,'18×2+12÷3-5')
    assert.equal((await data()).date,'2024-02-29')
    assert.equal(await el('.note input').inputValue(),'和朋友喝咖啡')
    await key('=')
    assert.equal(await text('.formula'),'35.00')
    await key('again')
    assert.equal((await book()).records.length,1)
    await type('35')
    await tap('.finish')
    assert.match(await text('#popup'),/重复记账/)
    await shot('duplicate')
    await cancel()
    assert.equal((await book()).records.length,1)
    assert.equal((await data()).amount,'35')
    await tap('.finish')
    await ok()
    assert.equal((await book()).records.length,2)
    await tab('plus')
    assert.equal(await count('#popup:not([hidden])'),0)
    await type('12345678.99+87654321.99-12345678.99+5÷3×2-1')
    await inspect('long-formula',true)
    await el('.amount').dispatchEvent('contextmenu')
    await back()
    await tab('user')
    await menu('wallet')
    await el('.pref-choice select').selectOption('0')
    await back()
    await tab('ledger')
    await tab('plus')
    await tap('.today-link')
    await el('.pay-picker select').selectOption('2')
    await type('62')
    await tap('.finish')
    await tab('plus')
    assert.equal((await data()).wallet,2)
    await back()
    console.log('支付偏好、手动置顶、补记、计算、意外刷新后恢复草稿、重复提醒与继续记账通过')

    await p.evaluate(()=>{
      const app = getApp(), b = load('lib/example')()
      app.update((book)=>{
        book.records.push(...b.records)
        book.records.push(...['2026-03-21','2026-09-27','2026-10-10','2026-12-04'].map((date,i)=>({
          id:'cup'+i,kind:'out',date,time:'14:25',method:'p1',cat:'coffee',value:[1850,3200,2900,2150][i],note:['冰拿铁','手冲咖啡','和同事喝咖啡','桂花拿铁'][i],
        })))
      })
      app.month='2026-12'
      current().refresh()
    })
    await tap('[data-hit=search]')
    await tap('.find-scopes [data-id=all]')
    assert.equal((await data()).total,55)
    assert.equal((await data()).more,true)
    await el('.find-method select').selectOption('2')
    await el('.find-cat select').selectOption('4')
    await el('[data-field=minimum]').fill('18')
    await el('[data-field=maximum]').fill('32')
    assert.equal((await data()).total,4)
    assert.match(await text('.result'),/101.00/)
    await tap('.find-scopes [data-id=range]')
    await el('[data-field=start] input').fill('2026-03-21')
    await el('[data-field=end] input').fill('2026-12-04')
    await el('.filter input[data-field=keyword]').fill('拿铁')
    assert.equal((await data()).total,2)
    await el('.filter input[data-field=keyword]').fill('')
    await inspect('search')
    await top()
    await shot('search')
    assert.equal(await count('.record-row'),4)
    await el('.record-row').first().tap()
    await back()
    assert.equal((await data()).scope,'range')
    assert.equal((await data()).total,4)
    await el('[data-field=minimum]').fill('33')
    assert.match(await text('.filter-error'),/最低/)
    assert.equal(await count('.record-row'),0)
    await tap('.reset')
    assert.equal((await data()).method,'')
    await tap('.calendar-toggle')
    await el('input[type=month]').fill('2024-02')
    await tap('.day[data-date="2024-02-13"]')
    await tap('.primary')
    assert.equal((await data()).date,'2024-02-13')
    await back()
    await back()
    await tap('.eye-hit')
    await tap('[data-hit=search]')
    assert.equal(await count('.find-money'),0)
    await el('.filter input[data-field=keyword]').fill('35.00')
    assert.equal((await data()).total,0)
    await back()
    await tap('.eye-hit')
    console.log('跨月与自选日期、金额上下限、分类和支付方式联查、历史日期补记与隐藏金额通过')

    // 模拟两个未读会话，打开一个不能清掉另一个的提示。后台不参与本测试。
    await p.evaluate(async()=>{
      const app=getApp()
      app.sync.pause()
      app.member.owner='preview-owner'
      window.openReplies = new Set([71,72])
      window.calls = []
      function item(id) {
        const first = id===71
        return { id, category:first?'idea':'issue', state:'ANSWERED', speaker:'STAFF',
          content:first?'能不能直接补记以前月份的账单？':'可以把常用的分类放到前面吗？',
          lastContent:first?'选中历史月份，点「记一笔」就能补记。':'长按记账页的分类就可以置顶啦。',
          createdAt:Date.now()-3600000, lastAt:Date.now()-60000*id, messageCount:2,
          lastMessageId:id*10+2, unread:openReplies.has(id) }
      }
      app.api.call=async(owner,method,path,params)=>{
        calls.push([owner,method,path])
        if(owner!=='preview-owner')throw Error('身份错误')
        if(method==='GET' && path==='/vip')return {active:false,paused:false,expiresAt:0}
        if(method==='GET' && path==='/profile')return {userNo:'10008',nickname:'橘子汽水',avatar:'diary',revision:2}
        if(method==='GET' && path==='/feedback?recent=true')
          return {items:[item(71),item(72)],unread:!!openReplies.size,total:2}
        const match=path.match(/^\/feedback\/(71|72)\/(messages|read)$/)
        if(!match)throw Error('请求超出范围')
        const id=Number(match[1]), v=item(id)
        if(method==='GET' && match[2]==='messages')return {item:v,messages:[
          {id:id*10+1,content:v.content,createdAt:v.createdAt,speaker:'USER'},
          {id:id*10+2,content:v.lastContent,createdAt:v.lastAt,speaker:'STAFF'},
        ]}
        if(method==='POST' && match[2]==='read' && params.messageId===v.lastMessageId) {
          await new Promise((done)=>setTimeout(done,60))
          openReplies.delete(id)
          return {}
        }
        throw Error('错误回执')
      }
      await current().checkReplies()
    })
    assert.equal(await count('.tab-reply-dot'),1)
    await tab('user')
    assert.equal(await count('.menu-reply-dot'),1)
    await p.evaluate(()=>{scroller.scrollTop=scroller.scrollHeight})
    await shot('unread')
    await menu('receipt')
    await el('.note-card').first().waitFor()
    assert.equal((await data()).mode,'mine')
    assert.equal(await count('.note-status.has-new'),2)
    await shot('feedback')
    for(const id of [71,72]) {
      await tap('[data-hit=openThread][data-id="'+id+'"]')
      await el('.thread-summary').waitFor()
      await back()
      await p.waitForFunction(()=>!current().data.busy)
      assert.equal(await count('.note-status.has-new'),id===71?1:0)
      await back()
      assert.equal(await count('.menu-reply-dot'),id===71?1:0)
      assert.equal(await count('.tab-reply-dot'),id===71?1:0)
      if(id===71)await menu('receipt')
    }
    assert.deepEqual(await p.evaluate(()=>calls.filter((v)=>v[1]==='POST').map((v)=>v[2])),['/feedback/71/read','/feedback/72/read'])
    assert.equal(await p.evaluate(()=>JSON.stringify(localStorage).includes('常用的分类放到前面')),false)
    console.log('底栏与意见反馈红点、进入我的反馈、两条未读分别确认、回执与返回竞态通过')

    await p.evaluate(async()=>{
      const app=getApp(), sync=app.sync
      sync.pause()
      const base=load('lib/example')()
      app.storage.save(base,{accountId:'preview-owner',revision:8,dirty:false,pending:''})
      app.book=base
      window.revision=9
      window.pushes=[]
      const copy=(v)=>JSON.parse(JSON.stringify(v))
      const remote=copy(base)
      remote.name='云端小橘'
      remote.records[0].note='和同事午餐'
      remote.records[1].value=600
      remote.records[2].time='09:15'
      remote.records[3].method='p1'
      remote.records[4].note='十二月工资'
      remote.records[5].note='云端备注'
      remote.records[6].value=5800
      const del=remote.records.splice(7,1)[0].id
      const {records,version,...settings}=remote
      sync.api={
        configured:true, account:async()=> 'preview-owner',
        changes:async(owner,from)=>({from,revision:window.revision,firstMutationId:'m9',mutationId:'m'+window.revision,
          reset:false,upserts:records.slice(0,7).map((entry,index)=>({entry,index})),deletes:[del],settings}),
        push:async(_,req)=>{ pushes.push(req); return {revision:req.expectedRevision+1,mutationId:req.mutationId} },
      }
      app.update((b)=>{
        b.name='本机小橘'
        b.records[0].note='工作午餐'
        b.records[1].value=500
        b.records[2].time='08:30'
        b.records[3].method='p2'
        b.records[4].note='当月工资到账'
        b.records[5].note='本机备注'
        b.records[7].value=7100
        b.records[8].note='另一笔修改'
        b.records.splice(6,1)
      })
      await sync.run({retry:true})
    })
    await menu('phone')
    assert.equal((await data()).state.conflict.rows,8)
    assert.equal(await count('.dispute-row'),5)
    await el('.review-line').first().tap()
    assert.match(await text('#popup'),/工作午餐[\s\S]*和同事午餐/)
    await shot('compare')
    await ok()
    await el('.dispute-row [data-side=local]').first().tap()
    await el('.dispute-row [data-side=remote]').nth(1).tap()
    await tap('.apply-picks')
    assert.equal(await count('#popup:not([hidden])'),0)
    assert.equal(await p.evaluate(()=>pushes.length),0)
    await top()
    await inspect('review')
    await shot('review')
    await tap('[data-step="1"]')
    assert.equal(await count('.dispute-row'),3)
    assert.equal((await data()).selected,2)
    await tap('[data-hit=fillRemaining][data-side=remote]')
    await tap('.review-settings [data-side=local]')
    await tap('.apply-picks')
    assert.match(await text('#popup'),/本机 1 笔，云端 7 笔/)
    assert.match(await text('#popup'),/1 笔将不再保留/)
    await p.evaluate(()=>{window.revision++})
    await ok()
    await p.waitForFunction(()=>!current().data.state.busy)
    assert.equal((await data()).selected,0)
    assert.equal(await p.evaluate(()=>pushes.length),0)
    assert.match((await data()).state.problem,/已有变化/)
    await el('.dispute-row [data-side=local]').first().tap()
    await tap('[data-hit=fillRemaining][data-side=remote]')
    await tap('.review-settings [data-side=local]')
    await tap('.apply-picks')
    await shot('confirm')
    await cancel()
    assert.equal((await data()).selected,8)
    await tap('.apply-picks')
    await ok()
    await p.waitForFunction(()=>current().data.state.label==='已同步')
    const merged=await book()
    assert.equal(merged.records[0].note,'工作午餐')
    assert.equal(merged.records[1].value,600)
    assert.equal(merged.name,'本机小橘')
    assert.equal(merged.records[7].note,'另一笔修改')
    assert.equal(merged.records.length,47)
    assert.equal(await p.evaluate(()=>pushes.length),1)
    await back()
    await menu('folder')
    assert.equal(await count('.restore-point'),2)
    const labels=await el('.restore-point .bold').allTextContents()
    assert.deepEqual(labels,['合并前的本机账本','合并前的云端账本'])
    await shot('restore')
    for(const i of [0,1]) {
      await el('.point-use').nth(i).tap()
      assert.match(await text('#popup'),new RegExp(labels[i]))
      await cancel()
    }
    await el('.point-clear').last().tap()
    await ok()
    assert.equal(await count('.restore-point'),1)
    assert.equal(await text('.restore-point .bold'),'合并前的本机账本')
    assert.deepEqual(await book(),merged)
    console.log('八笔跨页选择、双端对比、删除与设置、旧版选择作废、一次提交和一对恢复点通过')
    await back()
    await p.evaluate(async()=>{
      const app = getApp()
      const remote = JSON.parse(JSON.stringify(app.book))
      remote.records.shift()
      remote.records[0].note = '新版本的地铁票'
      app.sync.pause()
      app.storage.setCloud(null)
      app.sync.api = {
        configured:true, account:async()=> 'preview-owner',
        read:async()=>({revision:21,book:remote,mutationId:'read21'}),
        write:async(_,req)=>({revision:req.expectedRevision+1,mutationId:req.mutationId}),
      }
      await app.sync.run({enable:true})
    })
    await menu('phone')
    await tap('[data-hit=toggleReview]')
    assert.equal(await count('.dispute-row'),2)
    assert.match(await el('.dispute-row').first().innerText(),/仅本机有这笔账单/)
    await el('.dispute-row [data-side=local]').first().tap()
    await el('.dispute-row [data-side=remote]').last().tap()
    await top()
    await shot('full-review')
    await tap('.apply-picks')
    await ok()
    await p.waitForFunction(()=>current().data.state.label==='已同步')
    assert.equal((await book()).records.length,47)
    assert.equal((await book()).records[1].note,'新版本的地铁票')
    await back()
    await p.evaluate(()=>{
      const app=getApp()
      app.sync.pause()
      app.storage.setCloud(null)
      app.member.owner=''
      app.update((b)=>{
        const sample=b.records[0]
        b.records=Array.from({length:405},(_,i)=>({...sample,id:'sample'+i,note:'模拟账单 '+i}))
      })
    })
    await tab('ledger')
    await tap('[data-hit=search]')
    await tap('.find-scopes [data-id=all]')
    assert.equal((await data()).resultPages,3)
    await el('.search-pager [data-step="1"]').first().tap()
    assert.match(await el('.record-title').first().innerText(),/200/)
    await el('.record-row').first().tap()
    await back()
    assert.equal((await data()).resultPage,2)
    await el('.search-pager [data-step="1"]').first().tap()
    assert.equal(await count('.record-row'),5)
    assert.match(await el('.record-title').last().innerText(),/404/)
    console.log('整本差异逐笔保留、跨 200 笔翻页、详情返回原位置和最后一页通过')
    assert.deepEqual(errors,[])
  } catch (error) {
    console.error('当前页面',await p.evaluate(()=>current()?.path),errors)
    if(dir)await p.screenshot({path:resolve(dir,'failure.png')})
    throw error
  } finally { await browser.close() }
}
run().catch((e)=>{console.error(e);process.exitCode=1})
