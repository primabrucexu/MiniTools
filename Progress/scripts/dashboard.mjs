import { readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { readProject } from './read-project.mjs'

const root = resolve(process.argv[2] ?? '.')
if (!statSync(root).isDirectory()) throw Error('请指定项目目录')

const pages = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']]
])

const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
  const host = '127.0.0.1:' + server.address().port
  if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
    return res.writeHead(403).end()
  if (req.method !== 'GET') return res.writeHead(405).end()
  try {
    if (req.url === '/project.json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      return res.end(JSON.stringify(readProject(root)))
    }
    const page = pages.get(req.url)
    if (!page) return res.writeHead(404).end()
    res.setHeader('Content-Type', page[1] + '; charset=utf-8')
    res.end(readFileSync(new URL('../dashboard/' + page[0], import.meta.url)))
  } catch {
    res.writeHead(500).end()
  }
})

server.listen(0, '127.0.0.1', () => {
  console.log('http://127.0.0.1:' + server.address().port + '/')
  console.log('按 Ctrl+C 关闭看板服务')
})
