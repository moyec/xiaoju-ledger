const U = require('../../lib/ui')
const { retention } = require('../../lib/recovery')

// 帮助内容随小程序一起发布，离线也能查看。保留期限和「最近删除」共用配置。
const questions = [
  {
    id: 'record', icon: 'ledgerOn', title: '怎么记一笔支出或收入？',
    steps: [
      '点底部的「＋」，选择支出或收入。',
      '选好分类，输入金额，也可以直接算加减乘除。',
      '核对日期和支付方式，点「完成」。',
    ],
  },
  {
    id: 'preferences', icon: 'grid', title: '怎么置顶分类、设置默认支付？',
    steps: [
      '在记账页长按分类可置顶，再长按一次取消。也可在「我的 → 分类管理」里设置。',
      '打开「我的 → 支付方式」，点「默认支付方式」。',
      '选择记住上次使用、按列表顺序，或固定一种支付方式。',
    ],
    tip: '两项偏好只用于本机当前账号和账本。',
    demoTip: '示例里的设置不会影响自己的账本。',
  },
  {
    id: 'draft', icon: 'receipt', title: '没记完就退出了怎么办？',
    steps: [
      '重新进入同一账本，点「＋」。编辑旧账单时，请再打开那笔账单的编辑页。',
      '点「继续填写」，核对日期、分类和金额后再保存。',
    ],
    tip: '草稿只存在本机。2 分钟内有相同收支类型、分类和金额时会提示。确认是两笔后可点「仍然保存」。',
    demoTip: '退出示例账本时，示例里的草稿也会清除。',
  },
  {
    id: 'find', icon: 'search', title: '怎么补记和跨月查账？',
    steps: [
      '在「明细」切换到以前的月份，点「＋」。确认日期，或直接在日历点选某一天补记。',
      '点明细页的放大镜，选择「全部月份」或「自选日期」。',
      '按金额范围、支付方式、分类和关键词筛选。点「重置」清空条件。',
    ],
    tip: '支出按扣除退款后的金额筛选。开启金额隐藏时，金额筛选也会隐藏。',
  },
  {
    id: 'edit', icon: 'pencil', title: '怎么修改或删除账单？',
    steps: [
      '在「明细」里点开要修改的账单。',
      '点「编辑账单」，改好后点「完成」。',
    ],
    tip: '要删除，点「删除账单」并确认。',
  },
  {
    id: 'restore', icon: 'erase', title: '误删的账单怎么找回？',
    steps: [
      '在「我的」里打开「最近删除」。',
      '找到这笔账单，点「恢复」并确认。',
    ],
    tip: `仅在本机保留，最多 ${retention.days} 天、${retention.max} 笔。`,
    demoTip: '示例账单只在退出示例账本前可恢复。',
  },
  {
    id: 'budget', icon: 'calendar', title: '怎么设置每月预算？',
    steps: [
      '点底部「预算」，选好月份。',
      '点「设置预算」，填写月总预算。',
      '按需分配分类预算，点「保存预算」。',
    ],
    tip: '预算用到 80% 时，预算页会提醒你。',
  },
  {
    id: 'profile', icon: 'userOn', title: '怎么看用户编号、换头像？',
    steps: [
      '在「我的」点头像或「编辑资料」，打开「个人信息」。',
      '连接微信后，点编号或旁边的图标即可复制。',
      '改好昵称、选好小橘头像，点「保存修改」。',
    ],
    tip: '同一微信账号可同步昵称和头像。账单同步需单独开启。',
    demoTip: '示例里可以试换头像。退出示例后才能连接微信、查看编号。',
  },
  {
    id: 'assets', icon: 'wallet', title: '怎么删除资产账户？',
    steps: [
      '在「我的 → 资产账户」点开自建账户。',
      '点「删除账户」。有关联记录时，先选择接收账户，再确认迁移。',
      '对应支付方式也会删除，原账单和金额保留。',
    ],
    tip: '内置账户可在「编辑账户」里关闭「记账时可选」，保存后即停用。',
  },
  {
    id: 'sync', icon: 'phone', title: '账单存在哪里？换手机怎么办？',
    intro: '日常账本默认只保存在本机。',
    steps: [
      '旧手机打开「我的」→「云端同步」。',
      '点「微信登录并开启同步」，等同步完成。',
      '新手机用同一微信账号开启同步。',
    ],
    tip: '换机前，建议再存一份 JSON 备份。',
    demoTip: '示例账本不会同步，请退出示例后再操作。',
  },
  {
    id: 'conflict', icon: 'warn', title: '两台设备改了同一笔怎么办？',
    steps: [
      '在「我的 → 云端同步」点「查看对比」，逐笔核对本机和云端的版本。',
      '为每笔账单选择保留哪一端。有设置差异时，也要选择要保留的设置。',
      '点「按选择合并」并确认。想统一处理时，也可以直接选同一端。',
    ],
    tip: '逐笔合并前的两个版本可在「备份与恢复」里找回。下次替换时会更新恢复点。',
    demoTip: '示例账本不会同步。',
  },
  {
    id: 'backup', icon: 'folder', title: '怎么备份和恢复账本？',
    steps: [
      '在「我的」里打开「备份与恢复」。',
      '点「导出 JSON 备份」，保存好文件。',
      '点「选择备份文件」，核对后再恢复。',
    ],
    tip: '恢复会替换当前账本，请先备份。',
    demoTip: '示例中只能导出示例数据，不能恢复账本。',
  },
]

Page({
  ...U.basic(),
  data: {
    title: '使用帮助',
    questions: [],
    allExpanded: false,
  },
  onLoad() {
    const demo = getApp().demo
    this.setData({
      ui: U.layout(),
      demo,
      questions: questions.map(({ demoTip, ...item }, index) => ({
        ...item,
        tip: demo && demoTip ? demoTip : item.tip || '',
        expanded: index === 0,
      })),
    })
  },
  toggle(e) {
    const { id } = e.currentTarget.dataset
    const next = !this.data.allExpanded
    // 单题独立展开，阅读下一题时不收起上方内容，避免页面突然跳动。
    const questions = this.data.questions.map((q) => {
      if (!id) return { ...q, expanded: next }
      return q.id === id ? { ...q, expanded: !q.expanded } : q
    })
    this.setData({ questions, allExpanded: questions.every((q) => q.expanded) }, () => {
      if (id && questions.some((q) => q.id === id && q.expanded)) this.reveal(id)
    })
  },
  // 只把屏幕下方被遮住的部分移入视野，问题标题始终留在导航栏下方。
  reveal(id) {
    const query = wx.createSelectorQuery()
    query.select('#help-' + id).boundingClientRect()
    query.selectViewport().scrollOffset()
    // 最后一题下方的反馈入口也应避开底部手势区。
    const { questions, demo } = this.data
    if (!demo && id === questions[questions.length - 1].id) query.select('.help-footer').boundingClientRect()
    query.exec(([item, page, footer]) => {
      if (!item || !page || getApp().currentPage() !== this) return
      const { head, safe } = this.data.ui
      const { windowHeight } = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      const bottom = footer ? footer.bottom : item.bottom
      const move = Math.min(bottom + safe + 8 - windowHeight, item.top - head - 8)
      if (move > 0) wx.pageScrollTo({ scrollTop: Math.ceil(page.scrollTop + move), duration: 180 })
    })
  },
  demo() {
    // 切换后从明细页开始，避免返回到上一个账本的帮助或详情页。
    U.confirmDemo(() => wx.reLaunch({ url: '/pages/main/index' }))
  },
})
