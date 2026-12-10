// 全部是虚构数据，不对应任何真实账号、群或聊天记录。
// createTime 用相对秒数（负数 = 启动前多少秒），启动时换算成 epoch 秒。

export const SELF_WXID = 'wxid_mock_self'
export const GROUP_ID = 'mock_team@chatroom'
export const GROUP_NAME = 'Mock 测试群'

export const contacts = [
  { username: 'wxid_mock_alice', remark: 'Alice（测试）', nick_name: 'Alice', alias: 'mock_alice' },
  { username: 'wxid_mock_bob', remark: null, nick_name: 'Bob', alias: null },
  { username: 'wxid_mock_carol', remark: null, nick_name: 'Carol', alias: 'mock_carol' },
  { username: 'filehelper', remark: null, nick_name: '文件传输助手', alias: null },
  { username: GROUP_ID, remark: null, nick_name: GROUP_NAME, alias: null },
  { username: 'gh_mock_news', remark: null, nick_name: 'Mock 资讯号', alias: null },
]

// 发送结果由收件 wxid 决定，方便测 SDK 的歧义处理。也可以用 POST /__mock/send-mode 覆盖。
export const sendOutcomeByWxid = {
  wxid_mock_submitted: 'submitted_unconfirmed',
  wxid_mock_ambiguous: 'status_unknown',
  wxid_mock_failed: 'failed',
  wxid_mock_empty: 'empty',
  wxid_mock_malformed: 'malformed',
  wxid_mock_drop: 'drop',
}

export const messages = [
  { chatId: 'wxid_mock_alice', sender: 'wxid_mock_alice', body: '早上好，今天的周报发我一份', createTime: -3600 },
  { chatId: 'wxid_mock_alice', sender: SELF_WXID, fromSelf: true, body: '好的，十点前发', createTime: -3500 },
  { chatId: 'wxid_mock_bob', sender: 'wxid_mock_bob', kind: 'image', body: '[图片]', createTime: -3000,
    media: { cdnUrl: 'https://cdn.example.invalid/mock/image-1.jpg', length: 20480 } },
  { chatId: 'wxid_mock_bob', sender: 'wxid_mock_bob', kind: 'audio', body: '[语音]', createTime: -2900,
    media: { cdnUrl: 'https://cdn.example.invalid/mock/voice-1.silk', length: 4096, durationSeconds: 3 } },
  { chatId: GROUP_ID, sender: 'wxid_mock_carol', body: '@我 明天的会改到下午三点', createTime: -2400,
    mentionedIds: [SELF_WXID], isMentioned: true },
  { chatId: GROUP_ID, sender: 'wxid_mock_alice', body: '收到', createTime: -2300 },
  { chatId: GROUP_ID, sender: 'wxid_mock_bob', kind: 'url', body: '示例文章', createTime: -2000,
    urlLink: { title: '示例文章', description: '一篇虚构的文章', url: 'https://example.com/mock-article', thumbUrl: '' } },
  { chatId: GROUP_ID, sender: 'wxid_mock_alice', body: '同意楼上', createTime: -1900,
    refer: { svrId: '900001', fromUser: 'wxid_mock_bob', chatUser: GROUP_ID, displayName: 'Bob', content: '示例文章' } },
  { chatId: 'wxid_mock_carol', sender: 'wxid_mock_carol', kind: 'mini_program', body: '示例小程序', createTime: -1500,
    miniProgram: { title: '示例小程序', description: '', appId: 'wx_mock_app', username: 'gh_mock_app', pagePath: 'pages/index', thumbUrl: '' } },
  { chatId: 'wxid_mock_carol', sender: 'wxid_mock_carol', kind: 'recalled', body: '"Carol" 撤回了一条消息', createTime: -1400,
    recall: { replacedMsgId: '900002', text: '"Carol" 撤回了一条消息' } },
  { chatId: 'filehelper', sender: SELF_WXID, fromSelf: true, body: '备忘：买牛奶', createTime: -600 },
  { chatId: 'gh_mock_news', sender: 'gh_mock_news', kind: 'url', body: '本周资讯', createTime: -300,
    urlLink: { title: '本周资讯', description: '', url: 'https://example.com/mock-news', thumbUrl: '' } },
]

export const unread = { wxid_mock_alice: 1, [GROUP_ID]: 2, gh_mock_news: 1 }
