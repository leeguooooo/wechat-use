import { createMockBridge } from '../server.mjs'

export async function startMock(options = {}) {
  const bridge = createMockBridge({ port: 0, ...options })
  await bridge.listen()
  return bridge
}

export async function getJson(url, init = {}) {
  const res = await fetch(url, init)
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}

export function postJson(url, body, headers = {}) {
  return getJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
}

/**
 * 连上 SSE，收集事件直到 done(events) 为真或超时。返回 [{ event, data }]，data 已 JSON.parse。
 * onOpen 在响应头到达后调用，可以在这里注入消息。
 */
export async function collectSse(url, { headers = {}, done, onOpen, timeoutMs = 3000 } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const events = []
  const comments = []
  try {
    const res = await fetch(url, { headers: { Accept: 'text/event-stream', ...headers }, signal: controller.signal })
    if (res.status !== 200) throw new Error('SSE status ' + res.status + ': ' + await res.text())
    if (onOpen) await onOpen()
    const decoder = new TextDecoder()
    let buffer = ''
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true })
      let i
      while ((i = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, i)
        buffer = buffer.slice(i + 2)
        let event = 'message'
        const data = []
        for (const line of block.split('\n')) {
          if (line.startsWith(':')) comments.push(line)
          else if (line.startsWith('event:')) event = line.slice(6).trim()
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
        }
        if (data.length) events.push({ event, data: JSON.parse(data.join('\n')) })
      }
      if (done && done(events, comments)) break
    }
  } catch (error) {
    if (error.name !== 'AbortError') throw error
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
  return { events, comments }
}
