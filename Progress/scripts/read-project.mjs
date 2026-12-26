import { spawnSync } from 'node:child_process'
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const complete = /^(?:已完成|完成)$/
const stageStatus = /未开始|进行中|受阻|已完成/
const ids = text => text.match(/\bF\d+(?:\.\d+)*\b/g) ?? []
const plain = text => text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|`/g, '').trim()
function first(lines, pattern) {
  for (const { text } of lines) {
    const match = text.match(pattern)
    if (match) return match[1]
  }
  return null
}

// Only traverse real directories, including when the project uses Windows junctions.
function read(root, file, issues, required = false) {
  try {
    let path = root
    for (const part of file.split('/')) {
      if (!part || /[:\\]|[. ]$/.test(part)) throw Error('路径越界')
      path = join(path, part)
      const stat = lstatSync(path)
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw Error('拒绝链接或特殊文件')
    }
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  } catch (error) {
    if (required || error.code !== 'ENOENT') issues.push(`${file} 无法读取（${error.code ?? error.message}）`)
    return null
  }
}

function markdown(text, file) {
  let fence
  const lines = []
  for (const [n, raw] of (text ?? '').split(/\r?\n/).entries()) {
    if (fence) {
      if (fence.test(raw)) fence = null
      continue
    }
    const marker = raw.trim().match(/^(`{3,}|~{3,})/)?.[1]
    if (marker) fence = new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`)
    else if (raw.trim()) lines.push({ text: plain(raw), raw, source: `${file}:${n + 1}` })
  }
  return lines
}

function section(lines, heading) {
  const start = lines.findIndex(row => heading.test(row.text))
  if (start < 0) return []
  const depth = lines[start].text.match(/^#+/)[0].length
  const endHeading = new RegExp(`^#{1,${depth}}\\s`)
  let end = start + 1
  while (end < lines.length && !endHeading.test(lines[end].text)) end++
  return lines.slice(start + 1, end)
}

function checklist(lines) {
  const items = []
  for (const [i, row] of lines.entries()) {
    const match = row.text.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/)
    if (!match) continue
    const item = { text: match[2], done: match[1] !== ' ', source: row.source }
    const links = [...row.raw.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map(m => m[1])
    const evidence = lines[i + 1]?.text.match(/^(?:[-*]\s*)?(?:证据|验证结果|验收结果|验证)\s*[:：]\s*(.+)/)?.[1]
    if (evidence || links.length) item.evidence = evidence || links.join('、')
    items.push(item)
  }
  return { items, passed: items.filter(item => item.done).length, total: items.length }
}

function readFeatures(root, issues, home) {
  const features = []
  let index = null
  for (const file of ['docs/feature/index.json', '.progress/feature/index.json']) {
    const linked = home.some(row => row.raw.includes('](' + file + ')') || row.raw.includes('](./' + file + ')'))
    const json = read(root, file, issues, linked)
    if (json === null) continue
    let entries
    try { entries = JSON.parse(json)?.feature } catch {}
    if (!Array.isArray(entries)) {
      issues.push(`${file} 无法解析功能索引，请检查 JSON 和 feature 数组`)
      continue
    }
    index ??= file
    for (const entry of entries) {
      const id = entry?.id
      if (typeof id !== 'string' || !id.trim() || features.some(f => f.id === id)) {
        issues.push(`${file} 功能编号缺失或重复（${typeof id === 'string' ? id : '未知'}）`)
        continue
      }
      for (const key of ['summary', 'status', 'milestone']) {
        if (entry[key] != null && typeof entry[key] !== 'string') {
          issues.push(`${file} 中 ${id} 的 ${key} 不是文本，已忽略`)
          entry[key] = null
        }
      }
      const name = typeof entry.document === 'string' ? entry.document.replaceAll('\\', '/').replace(/^\.\//, '') : ''
      if (/(^|\/)template\.md$/i.test(name)) continue
      const path = `${dirname(file)}/${name}`
      const valid = /\.md$/i.test(name)
      if (!valid) issues.push(`${file} 中 ${id} 未提供有效的 Markdown 主文档`)
      const lines = valid ? markdown(read(root, path, issues, true), path) : []
      const source = lines[0]?.source ?? file + ':1'
      const title = first(lines, /^#\s+(?:F[\d.]+\s*[:：]?\s*)?(.+)$/)
      const status = first(lines, /^(?:>\s*)?STATUS\s*[:：]\s*(.+)$/i)
      const verification = lines.find(row => /^##\s+(Verification|验证记录|验证结果)$/i.test(row.text))?.source
      if (!entry.status)
        issues.push(`${id} 在 ${file} 缺少功能状态${status ? '，主文档为“' + status + '”' : ''}`)
      if (status && entry.status && status !== entry.status)
        issues.push(`${id} 状态冲突，${file} 为“${entry.status}”，${path} 为“${status}”`)
      const blocker = first(section(lines, /^##\s+Relation$/i), /^[-*]\s+Blocked by\s*[:：]\s*(.+)$/i)
      const ac = checklist(section(lines, /^##\s+Acceptance Criteria$/i))
      if (entry.status === '部分完成' && ac.total && ac.passed === ac.total)
        issues.push(`${id} 验收项已勾选 ${ac.passed}/${ac.total}，状态仍为部分完成，请核对剩余范围（${source}）`)
      if (complete.test(entry.status) && ac.passed < ac.total)
        issues.push(`${id} 标为完成，仍有未勾选验收项（${source}）`)
      features.push({ id, title, summary: entry.summary ?? null, status: entry.status ?? null, verification,
        milestone: entry.milestone ?? null, blocker, source, ...ac })
    }
  }
  return { index, features }
}

function readStages(roads, home, features, issues) {
  const stages = []
  const candidates = new Set()
  for (const road of roads) {
    for (const [i, heading] of road.entries()) {
      const stage = heading.text.match(/^##\s+(M\d+)\b[\s:：-]*(.*)$/)
      if (!stage) continue
      const [, id, title] = stage
      const lines = section(road.slice(i), /^##\s/)
      const { source } = heading
      if (stages.some(s => s.id === id)) {
        issues.push(`${id} 重复出现，只统计首份清单（另见 ${source}）`)
        continue
      }
      for (const { text } of lines) {
        for (const fid of ids(text)) {
          const feature = features.find(f => f.id === fid)
          if (/^(?:[-*]\s*)?关联功能[\s:：]/.test(text)) {
            if (!feature) issues.push(`${source} 关联的 ${fid} 未在功能索引登记`)
            else if (feature.milestone && feature.milestone !== id)
              issues.push(`${fid} 里程碑归属冲突，已有 ${feature.milestone}，${source} 关联 ${id}`)
            else feature.milestone = id
          } else if (!feature && /^(?:[-*+]\s*)?(?:\[[ xX]\]\s*)?候选/.test(text)) {
            candidates.add(fid)
          }
        }
        // Hunter uses a parenthesized ID in the check label. Ignore incidental references in prose.
        const label = text.match(/^[-*+]\s+\[[ xX]\]\s+[^，。；（(]*[（(](F\d+(?:\.\d+)*)[）)]/)
        if (label && !features.some(f => f.id === label[1])) candidates.add(label[1])
      }
      const table = home.find(row => new RegExp(`^\\|\\s*${id}\\b`).test(row.text))
      const stated = table?.text.match(/(\d+)\s*\/\s*(\d+)/)
      const items = checklist(lines)
      if (!items.total && stated)
        issues.push(`${id} 首页列出了验收数，${source} 未提供清单`)
      else if (stated && (+stated[1] !== items.passed || +stated[2] !== items.total))
        issues.push(`${id} 验收数冲突，${table.source} 为 ${stated[0]}，${source} 为 ${items.passed}/${items.total}`)
      const intro = home.find(row => row.text.startsWith(id + ' '))?.text.split(/[。；]/)[0]
      const status = table?.text.match(stageStatus)?.[0] ?? first(lines, /^(?:[-*]\s*)?状态[\s:：]+(.+)/)
        ?? intro?.match(stageStatus)?.[0] ?? null
      const goal = first(lines, /^(?:[-*]\s*)?目标[\s:：]+(.+)/)
      if (complete.test(status) && items.passed < items.total)
        issues.push(`${id} 标为已完成，但清单仅勾选 ${items.passed}/${items.total}（${source}）`)
      stages.push({ id, title, goal, status, source, ...items })
    }
  }
  for (const stage of stages) {
    const members = features.filter(f => f.milestone === stage.id)
    stage.featureCount = members.length
    stage.completedFeatures = members.filter(f => complete.test(f.status)).length
  }
  return { stages, candidates: [...candidates] }
}

function recentCommits(root) {
  if (!lstatSync(join(root, '.git'), { throwIfNoEntry: false })) return []
  const git = spawnSync('git', ['--no-optional-locks', 'log', '--no-show-signature', '-5', '-z', '--format=%h%x00%as%x00%s'], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 3000,
    env: { ...process.env, GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1' }
  })
  if (git.status !== 0) return []
  const values = git.stdout.split('\0')
  const commits = []
  for (let i = 0; i + 2 < values.length; i += 3)
    commits.push({ hash: values[i], date: values[i + 1], title: values[i + 2] })
  return commits
}

export function readProject(root = process.cwd()) {
  if (!root || !statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw Error('项目目录不存在或不是文件夹')
  root = realpathSync(root)
  const issues = []
  const doc = file => markdown(read(root, file, issues), file)
  const main = doc('README.md')
  const supplement = doc('.progress/README.md')
  const home = [...main, ...supplement]
  const work = [main, supplement].flatMap(lines => section(lines, /^#{2,3}\s+当前工作$/))
  const summary = [main, supplement].map(lines => first(section(lines, /^##\s+建设进度$/), /^([^#|*-].+)$/)).find(Boolean)
  const { index, features } = readFeatures(root, issues, home)
  const current = first(work, /^(?:[-*]\s*)?(?:功能进度|当前功能|当前工作)[\s:：]+(.+)/)
  const declared = current?.match(/^(?:正在(?:开发|实施)|进行中)?[\s:：]*(F[\d.]+(?:[\s、，,]+F[\d.]+)*)/)?.[1]
  const currentIds = ids(declared ?? '').filter(id => features.some(f => f.id === id))
  const roads = [doc('docs/ROADMAP.md'), doc('.progress/ROADMAP.md'), supplement, main]
  return {
    name: first(home, /^#\s+(.+)/) ?? basename(root),
    summary: summary ?? first(home, /^([^#|<*-].+)$/),
    current, currentIds,
    next: first(work, /^(?:[-*]\s*)?下一步[\s:：]+(.+)/),
    blocker: first(work, /^(?:[-*]\s*)?(?:当前阻塞|阻塞)[\s:：]+(.+)/),
    index, features, ...readStages(roads, home, features, issues), issues, commits: recentCommits(root)
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  try {
    const project = readProject(args.find(arg => arg !== '--summary'))
    const omitItems = (key, value) => key === 'items' ? undefined : value
    console.log(JSON.stringify(project, args.includes('--summary') ? omitItems : null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
