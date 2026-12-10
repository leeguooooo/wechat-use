## 改动说明

<!-- 改了什么，为什么改。关联 issue 写在这里。 -->

## 测试方式

<!-- 跑了哪些命令，结果如何。默认：
node --experimental-vm-modules --test sdk/node/bridge.test.mjs examples/lib/*.test.mjs tools/mock-bridge/test/*.test.mjs
-->

## 检查

- [ ] 只用了虚构数据，没有真实聊天记录、wxid、群 ID 或带真实账号的截图
- [ ] 没有涉及核心实现的逆向细节（地址、偏移、二进制哈希等）
- [ ] 改了接口约定或 mock 时，`contracts/`、`tools/mock-bridge/` 和测试一起更新了

## 贡献者授权

第一次提交需要签署 [CLA](https://github.com/leeguooooo/wechat-use/blob/main/CLA.md)：在本 PR 下评论「我已阅读 CLA 并同意签署」。
