import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('本地看板只读当前项目，文档变化在下一次请求可见', { timeout: 10000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'progress-ui-'))
  const file = join(root, 'README.md')
  const server = spawn(process.execPath, ['scripts/dashboard.mjs', root], {
    cwd: new URL('../', import.meta.url), windowsHide: true
  })
  t.after(async () => {
    if (server.kill()) await once(server, 'exit')
    rmSync(root, { recursive: true, force: true })
  })
  const address = (await once(server.stdout, 'data'))[0].toString().split('\n')[0].trim()
  assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  for (const path of ['', 'app.js', 'style.css']) {
    const response = await fetch(address + path)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-security-policy'), /default-src 'self'/)
    await response.text()
  }
  const data = address + 'project.json'
  for (const [mark, passed] of [[' ', 0], ['x', 1]]) {
    writeFileSync(file, `# 示例\n## M1 导出\n- [${mark}] 导出记录`)
    const response = await fetch(data)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal((await response.json()).stages[0].passed, passed)
  }
  assert.equal((await fetch(address + 'README.md')).status, 404)
  assert.equal((await fetch(data, { method: 'POST' })).status, 405)
  assert.equal((await fetch(data, { headers: { Origin: 'https://example.org' } })).status, 403)
})
