import assert from 'node:assert/strict'
import test from 'node:test'

import { getJson, postJson, startMock } from './helpers.mjs'

test('expected_account 不一致时返回 400，不记录发送', async () => {
  const bridge = await startMock()
  try {
    const wrong = await postJson(bridge.url + '/send', { wxid: 'wxid_mock_alice', text: 'x', expected_account: 'wxid_mock_other' })
    assert.equal(wrong.status, 400)
    assert.deepEqual((await getJson(bridge.url + '/__mock/sent')).body.sent, [])
    const ok = await postJson(bridge.url + '/send', { wxid: 'wxid_mock_alice', text: 'x', expected_account: 'wxid_mock_self' })
    assert.equal(ok.status, 200)
    assert.equal(ok.body.status, 'delivered')
  } finally {
    await bridge.close()
  }
})

test('hermes：expectedAccount 不一致时返回 400 和 success:false 结构', async () => {
  const bridge = await startMock({ shape: 'hermes' })
  try {
    const wrong = await postJson(bridge.url + '/send', { chatId: 'wxid_mock_alice', message: 'x', expectedAccount: 'wxid_mock_other' })
    assert.equal(wrong.status, 400)
    assert.deepEqual(wrong.body, { submitted: null, retryable: false, success: false, error: 'bad_request', message: 'expected_account does not match the current account' })
    assert.deepEqual((await getJson(bridge.url + '/__mock/sent')).body.sent, [])
  } finally {
    await bridge.close()
  }
})
