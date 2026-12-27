const U = require('../../lib/ui')

// 说明和图片都随包提供，离线查看时无需连接账号或查询会员状态。
Page({
  ...U.basic(),
  data: {
    title: '关于',
    version: '1.5.5',
    demo: false,
    sections: [
      {
        id: 'privacy', icon: 'book', title: '记账与隐私',
        lines: ['不用登录就能记账、设预算、看统计。', '小橘不会读取你的微信交易记录。'],
      },
      {
        id: 'sync', icon: 'phone', title: '云端同步',
        lines: ['日常账本默认只保存在本机。', '开启后，可用同一微信账号跨设备记账。'],
      },
      {
        id: 'vip', title: '会员服务',
        lines: ['会员按次购买，不会自动续费。', '到期后仍可查看和导出已有账单。'],
      },
    ],
  },
  onLoad() {
    this.setData({ ui: U.layout(), demo: getApp().demo })
  },
})
