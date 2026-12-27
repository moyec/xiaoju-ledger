// 生成被 Git 忽略的本机文件。重复运行只补缺失的文件，保留已填写的配置。
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
function create(file, contents) {
  try {
    fs.writeFileSync(path.join(root, file), contents, { flag: 'wx', mode: 0o600 })
    console.log('已生成 ' + file)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
}
create('project.config.json', fs.readFileSync(path.join(root, 'project.config.example.json')))
create('miniprogram/lib/site.js', `// 仅填写客户端可见的地址，不要在小程序中存放任何密钥。
module.exports = {
  // 默认不连接服务端。启用时填写自己的 HTTPS 接口，例如 https://ledger.example.invalid/api/v1
  apiBase: '',
  // 默认使用随包图片。可选的静态资源地址以 / 结尾。
  imageBase: '',
}
`)
