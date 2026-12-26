import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { readProject } from '../scripts/read-project.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'progress-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'project')
  function write(path, text) {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  return { root, write, read: () => readProject(root) }
}

const index = 'docs/feature/index.json'
const home = `# 导出工具
## 建设进度
| 里程碑 | 完成后能做什么 | 状态 | 阶段验收 |
|---|---|---|---|
| [M1 文件导出](docs/ROADMAP.md#stage-m1) | 按日导出 | 🔵 进行中 | 1/3 |
### 当前工作
- **功能进度**　F002.1 进行中。
- **下一步**　核对空文件。
- **当前阻塞**　暂无。`

test('阶段、阶段内功能、当前功能 AC 分别为 1/3、1/2、3/4', t => {
  const { write, read } = fixture(t)
  write('README.md', home)
  write('docs/ROADMAP.md', `## M1 文件导出
- [x] **导出（F002）** [样本](../sample.md)
- [ ] **空文件（F002.1）** 只导出表头。
- [ ] **预览（F003）** 可检查预览。
~~~markdown
- [x] 示例（F004）
~~~`)
  write(index, JSON.stringify({ feature: [
    { id: 'F002', milestone: 'M1', status: '完成', document: 'export.md' },
    { id: 'F002.1', milestone: 'M1', status: '部分完成', mcp_status: '已实现', document: 'empty.md' },
    { id: 'F001', status: '冻结（旧体系）', document: 'old.md' }
  ] }))
  write('docs/feature/export.md', '# F002: 导出\n## Acceptance Criteria\n- [x] 正常导出')
  write('docs/feature/old.md', '# F001: 旧版\n## Acceptance Criteria\n- [ ] 已冻结')
  write('docs/feature/empty.md', `# F002.1: 空文件
> STATUS：部分完成
## Acceptance Criteria
- [x] AC1 只有表头
- [x] 文件名
- [x] 编码
- [ ] AC4 换行
~~~markdown
- [ ] 示例
~~~
## Risk
- [ ] 其他章节`)
  const project = read()
  const [stage] = project.stages
  const current = project.features.find(f => f.id === 'F002.1')
  assert.deepEqual([stage.passed, stage.total], [1, 3])
  assert.deepEqual([stage.completedFeatures, stage.featureCount], [1, 2])
  assert.deepEqual([current.passed, current.total, current.status], [3, 4, '部分完成'])
  assert.deepEqual(project.candidates, ['F003'])
  assert.equal(project.features.find(f => f.id === 'F001').status, '冻结（旧体系）')
  assert.match(project.next, /核对空文件/)
  assert.match(project.blocker, /暂无/)
})

test('轻量清单拆分并登记首个功能后，阶段计数和证据不变，重复读取不写入', t => {
  const { root, write, read } = fixture(t)
  const summary = '# 示例\n## 建设进度\nM1 交付，进行中。\n'
  const stage = '## M1 交付\n- [x] 生成[样本](../sample.md)\n- [ ] 校验样本'
  write('.progress/README.md', summary + stage)
  const before = read()
  assert.equal(before.features.length, 0)
  assert.deepEqual([before.stages[0].passed, before.stages[0].total], [1, 2])
  assert.equal(before.stages[0].status, '进行中')
  assert.deepEqual(readdirSync(join(root, '.progress')), ['README.md'])
  write('.progress/README.md', summary)
  write('.progress/ROADMAP.md', stage + '\n\n关联功能：F007')
  write('.progress/feature/index.json', JSON.stringify({
    feature: [{ id: 'F007', status: '部分完成', document: 'check.md' }]
  }))
  write('.progress/feature/check.md', '# F007: 校验\n## Acceptance Criteria\n- [x] 已核对')
  const after = read()
  assert.deepEqual(after, read())
  assert.equal(after.features[0].milestone, 'M1')
  assert.equal(after.features[0].status, '部分完成')
  assert.equal(after.stages[0].completedFeatures, 0)
  assert.deepEqual([after.stages[0].passed, after.stages[0].total], [1, 2])
  assert.equal(after.stages[0].items[0].evidence, '../sample.md')
  assert.equal(readFileSync(join(root, '.progress/README.md'), 'utf8'), summary)
})

test('首页汇总与路线图、索引与主文档冲突时，保留原始计数和索引状态', t => {
  const { write, read } = fixture(t)
  write('README.md', home)
  write('docs/ROADMAP.md', '## M1 文件导出\n- [ ] 核对样本')
  write(index, JSON.stringify({ feature: [
    { id: 'F002.1', milestone: 'M1', status: '讨论中', document: 'sample.md' }
  ] }))
  write('docs/feature/sample.md', '# F002.1: 样本\n> STATUS：完成\n## Acceptance Criteria\n- [x] 文件生成')
  const { stages, features, issues } = read()
  assert.deepEqual([stages[0].passed, stages[0].total], [0, 1])
  assert.equal(features[0].status, '讨论中')
  assert.ok(issues.some(message => message.includes('1/3') && message.includes('0/1')))
  assert.ok(issues.some(message => message.includes('讨论中') && message.includes('完成')))
})

test('当前 AC 不混入依赖功能，集中验证记录保留位置但不计为验收项', t => {
  const { write, read } = fixture(t)
  write('README.md', '# 导出\n## 当前工作\n- 当前功能　F002.1 依赖 F003。')
  write(index, JSON.stringify({ feature: [
    { id: 'F002.1', status: '部分完成', document: 'export.md' },
    { id: 'F003', status: '已实现', document: 'data.md' }
  ] }))
  write('docs/feature/export.md', '# F002.1: 导出\n## Acceptance Criteria\n- [x] 导出\n## Verification\n- [x] 历史记录')
  write('docs/feature/data.md', '# F003: 数据\n## Acceptance Criteria\n- [ ] 存储')
  const p = read()
  assert.deepEqual(p.currentIds, ['F002.1'])
  assert.equal(p.features[0].total, 1)
  assert.equal(p.features[0].verification, 'docs/feature/export.md:4')
  assert.equal(p.features[0].status, '部分完成')
  assert.ok(p.issues.some(issue => issue.includes('F002.1') && issue.includes('1/1')))
})

test('无索引、空索引、损坏索引和缺失主文档分别处理，保留有效阶段', t => {
  const { write, read } = fixture(t)
  write('docs/ROADMAP.md', '## M1 交付\n- [ ] 核对')
  assert.equal(read().index, null)
  assert.deepEqual(read().issues, [])
  write('README.md', '# 测试\n[功能索引](docs/feature/index.json)')
  assert.ok(read().issues.some(issue => issue.includes('index.json')))
  write(index, '{"feature":[]}')
  assert.equal(read().index, index)
  write(index, '{')
  const broken = read()
  assert.ok(broken.issues.some(message => message.includes('index.json')))
  assert.equal(broken.stages[0].total, 1)
  write(index, '{"feature":[{"id":"F001","document":"missing.md"}]}')
  assert.ok(read().issues.some(message => message.includes('missing.md')))
})

test('主文档的完成状态不代替索引，阶段状态与验收不符时提示核对', t => {
  const { write, read } = fixture(t)
  write('README.md', home.replace('进行中', '已完成').replace('1/3', '1/2'))
  write('docs/ROADMAP.md', '## M1 文件导出\n- [x] 生成文件\n- [ ] 空数据')
  write(index, '{"feature":[{"id":"F002.1","milestone":"M1","document":"a.md"}]}')
  write('docs/feature/a.md', '# F002.1: 导出\n> STATUS：完成\n## Acceptance Criteria\n- [x] 输出')
  const p = read()
  assert.equal(p.stages[0].completedFeatures, 0)
  assert.ok(p.issues.some(issue => issue.includes('M1') && issue.includes('1/2')))
  assert.ok(p.issues.some(issue => issue.includes('F002.1')))
  write('docs/ROADMAP.md', '## M1 文件导出')
  assert.doesNotMatch(read().issues.join(' '), /0\/0/)
})

for (const document of ['../../../outside/private.md', 'alias/private.md']) {
  test(`拒绝读取项目外的主文档 ${document}`, t => {
    const { root, write, read } = fixture(t)
    write('../outside/private.md', '# F123: OUTSIDE_TITLE\n## Acceptance Criteria\n- [x] OUTSIDE_AC')
    write(index, JSON.stringify({ feature: [{ id: 'F123', document }] }))
    if (document.startsWith('alias/')) {
      try {
        symlinkSync(join(root, '../outside'), join(root, 'docs/feature/alias'), 'junction')
      } catch (error) {
        if (error.code === 'EPERM') return t.skip('当前环境不允许创建目录联接')
        throw error
      }
    }
    const project = read()
    assert.ok(project.issues.length > 0)
    assert.doesNotMatch(JSON.stringify(project), /OUTSIDE_TITLE|OUTSIDE_AC/)
  })
}
