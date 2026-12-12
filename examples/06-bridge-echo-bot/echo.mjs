import { pathToFileURL } from 'node:url'
import { WechatUseBridgeClient } from '../../sdk/node/bridge.mjs'

export async function echo(client, options = {}) {
  for await (const message of client.streamMessages(options)) {
    const { chat_username: chat, message_content: text } = message
    if (!chat || !text || message.sender_is_self || message.message_kind !== 'text') continue
    if (chat.endsWith('@chatroom') && !message.is_mentioned) continue
    try {
      const result = await client.sendText(chat, text, { signal: options.signal })
      if (result.status !== 'delivered') console.error('Send status', result.status)
    } catch (error) {
      console.error('Send failed or unconfirmed', error.name)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = new WechatUseBridgeClient({ baseUrl: 'http://127.0.0.1:18401' })
  await echo(client)
}
