const main = document.querySelector('main')
const sync = document.querySelector('#sync')
const reload = document.querySelector('#reload')
const esc = value => String(value || '未说明').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const icons = {
  work: 'M4 20V4m0 1c6-5 10 5 16 0v10c-6 5-10-5-16 0',
  stage: 'M5 3v18m0-16h14v5H5m0 4h9v5H5',
  feature: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l3 2',
  alert: 'M12 3 2 21h20L12 3Zm0 7v4m0 3v.1'
}
const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[key]}"/></svg>`
const source = text => `<small>${esc(text)}</small>`
const count = row => row.total ? `${row.passed} / ${row.total}` : '未提供清单'

function checklist(row, key) {
  if (!row.total) return ''
  const list = done => row.items.filter(item => item.done === done).map(item => `
    <li class="${done ? 'done' : ''}"><div>${esc(item.text)}
      ${source(item.source)}${item.evidence ? source(item.evidence) : ''}
    </div></li>`).join('')
  const pending = row.total - row.passed
  const unchecked = row.items.filter(item => item.done && !item.evidence).length
  return `${pending ? `<b>待验收 · ${pending}</b><ul>${list(false)}</ul>` : ''}
    ${row.passed ? `<details class="checks" data-key="${key}-passed" ${pending ? '' : 'open'}>
      <summary>已勾选 · ${row.passed}</summary>
      ${unchecked ? source(unchecked + ' 项证据待核对') : ''}
      ${row.verification ? source('集中验证记录 · ' + row.verification) : ''}
      <ul>${list(true)}</ul></details>` : ''}`
}

function record(row, project, parent = '') {
  const stage = 'featureCount' in row
  const key = esc(parent + row.id)
  const color = /^(已)?完成$/.test(row.status) ? (row.total && row.passed === row.total ? 'green' : 'amber') : /受阻|部分完成/.test(row.status)
    ? 'amber' : /讨论|设计|进行中|已实现/.test(row.status) ? 'blue' : ''
  const related = stage ? project.features.filter(f => f.milestone === row.id) : []
  const text = stage ? row.goal : row.summary
  return `<details data-key="${key}" class="record">
    <summary>
      <span class="number">${esc(row.id)}</span><strong>${esc(row.title || row.summary)}</strong>
      <span class="pill ${color}">${esc(row.status)}</span>
      <span class="ratio">${row.total ? `<progress aria-hidden="true" max="${row.total}" value="${row.passed}"></progress>` : ''}
        ${stage ? '' : 'AC '}${count(row)}</span>
    </summary>
    <div class="body">
      ${text ? `<p>${esc(text)}</p>` : ''}${source(row.source)}
      ${row.blocker ? `<p class="warning">功能阻塞 · ${esc(row.blocker)}</p>` : ''}
      ${row.milestone ? `<p>所属阶段 · ${esc(row.milestone)}</p>` : ''}
      ${checklist(row, key)}
      ${related.length ? `<b>阶段内正式功能 · 已完成 ${row.completedFeatures} / ${row.featureCount}</b>
        ${related.map(f => record(f, project, row.id + '-')).join('')}` : ''}
    </div></details>`
}

function features(p) {
  if (!p.index && !p.candidates.length) return ''
  const states = new Set(p.features.map(f => f.status || '未说明'))
  const groups = [...states].map(s => {
    const rows = p.features.filter(f => (f.status || '未说明') === s)
    return `<details class="group" data-key="group-${esc(s)}">
      <summary><strong>${esc(s)}</strong><span>${rows.length} 项</span></summary>
      ${rows.map(f => record(f, p)).join('')}</details>`
  }).join('')
  return `<section><h2>${icon('feature')}正式功能 <span>${p.index ? p.features.length || '暂无' : '未能确认'}</span></h2>
    ${groups}
    ${p.candidates.length ? `<div class="candidates">候选功能 · ${p.candidates.length}
      <div>${p.candidates.map(id => `<code>${esc(id)}</code>`).join('')}</div></div>` : ''}
  </section>`
}

function render(p) {
  const open = new Map([...main.querySelectorAll('details')].map(el => [el.dataset.key, el.open]))
  const focus = document.activeElement.closest('details')?.dataset.key
  const current = p.features.filter(f => p.currentIds.includes(f.id))
  const work = p.current || p.next || p.blocker
  document.title = p.name + ' · Progress'
  main.innerHTML = `<h1>${esc(p.name)}</h1>${p.summary ? `<p class="intro">${esc(p.summary)}</p>` : ''}
    ${work ? `<section class="focus">
      <div><b>${icon('work')}当前工作</b>${esc(p.current)}
        ${current.map(f => `<span class="active">${esc(f.id)} · AC ${count(f)}</span>`).join('')}</div>
      <div><b>下一步</b>${esc(p.next)}</div><div><b>当前阻塞</b>${esc(p.blocker)}</div>
    </section>` : ''}
    <div class="layout">
      ${p.issues.length ? `<section class="notice"><h2>${icon('alert')}待核对 <span>${p.issues.length}</span></h2>
        ${p.issues.map(issue => `<p>${esc(issue)}</p>`).join('')}</section>` : ''}
      <div class="scope">
        ${p.stages.length ? `<section><h2>${icon('stage')}里程碑 <span>${p.stages.length}</span><em>阶段验收</em></h2>
          ${p.stages.map(s => record(s, p)).join('')}</section>` : ''}
        ${!p.stages.length || !work ? `<section class="empty">
          ${!p.stages.length ? '未提供里程碑清单。' : ''}${!work ? '当前工作、下一步与阻塞未说明。' : ''}
        </section>` : ''}
        ${features(p)}
      </div>
      <section class="activity"><h2>${icon('history')}近期活动 <em>本地 Git</em></h2>
        ${p.commits.map(c => `<article><time>${esc(c.date)}</time><code>${esc(c.hash)}</code>
          <p>${esc(c.title)}</p></article>`).join('') || '<p class="empty">暂无可用的提交记录</p>'}
      </section>
    </div>`
  for (const el of main.querySelectorAll('details')) {
    if (open.has(el.dataset.key)) el.open = open.get(el.dataset.key)
    if (el.dataset.key === focus) el.firstElementChild.focus({ preventScroll: true })
  }
}

let previous, last
async function refresh() {
  if (document.hidden || reload.disabled) return
  reload.disabled = true
  try {
    const response = await fetch('/project.json', { signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw Error()
    const data = await response.text()
    if (data !== previous) render(JSON.parse(data))
    previous = data
    last = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    sync.textContent = '已同步 ' + last
    sync.className = 'live'
  } catch {
    sync.textContent = last ? '数据已过期 · ' + last : '读取失败，请重试'
    sync.className = 'warning'
  } finally {
    reload.disabled = false
  }
}
reload.onclick = refresh
document.addEventListener('visibilitychange', refresh)
setInterval(refresh, 5000)
refresh()
