// 线上只放公开的静态插画。地址来自随版本发布的清单，路径不包含账号、会话或账本数据。
const images = require('./hosted-images')
const site = require('./site')

function online(name) {
  const base = site.imageBase
  if (!base) return ''
  const file = images[name]
  if (typeof file !== 'string' || !/^[a-z][a-z0-9-]{0,39}-[0-9a-f]{20}\.webp$/.test(file)) return ''
  return base + file
}

module.exports = { online }
