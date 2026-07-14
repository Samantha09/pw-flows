/** 渲染单文件 HTML 报告：数据内嵌 + 内联 CSS/JS，离线双击即开。 */
import type { ReportData } from './types';

export function renderHtml(data: ReportData): string {
    // JSON 内嵌进 <script>，转义防 </script> 截断
    const json = JSON.stringify(data).replace(/</g, '\\u003c');
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>测试报告</title>
<style>
* { margin:0; padding:0; box-sizing:border-box; }
:root {
  --bg:#f5f6fa; --card:#fff; --border:#e5e7eb; --text:#1f2937; --muted:#6b7280;
  --green:#16a34a; --green-bg:#dcfce7; --red:#dc2626; --red-bg:#fee2e2;
  --gray:#9ca3af; --gray-bg:#f3f4f6; --blue:#2563eb; --amber:#d97706; --amber-bg:#fef3c7;
}
body { font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif; background:var(--bg); color:var(--text); font-size:14px; }
header { background:linear-gradient(135deg,#1e3a8a,#2563eb); color:#fff; padding:20px 32px; }
header h1 { font-size:20px; font-weight:600; margin-bottom:10px; }
.chips { display:flex; gap:10px; flex-wrap:wrap; }
.chip { background:rgba(255,255,255,.15); border-radius:6px; padding:3px 10px; font-size:12px; }
.chip b { font-weight:600; }
.cards { display:flex; gap:16px; padding:20px 32px; flex-wrap:wrap; }
.card { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:16px 24px; min-width:130px; flex:1; }
.card .num { font-size:28px; font-weight:700; }
.card .label { color:var(--muted); font-size:12px; margin-top:4px; }
.card.pass .num { color:var(--green); } .card.fail .num { color:var(--red); }
.card.skip .num { color:var(--gray); } .card.rate .num { color:var(--blue); }
.layout { display:flex; gap:16px; padding:0 32px 32px; align-items:flex-start; }
aside { width:220px; flex-shrink:0; background:var(--card); border:1px solid var(--border); border-radius:10px; padding:12px; position:sticky; top:16px; }
aside h3 { font-size:12px; color:var(--muted); margin:8px 8px 6px; text-transform:uppercase; }
.nav-item { display:flex; justify-content:space-between; align-items:center; padding:7px 10px; border-radius:6px; cursor:pointer; font-size:13px; }
.nav-item:hover { background:var(--gray-bg); }
.nav-item.active { background:#dbeafe; color:var(--blue); font-weight:600; }
.nav-item .cnt { background:var(--gray-bg); border-radius:10px; padding:0 8px; font-size:11px; color:var(--muted); }
.nav-item.active .cnt { background:#fff; color:var(--blue); }
.filters { display:flex; gap:6px; margin-bottom:8px; }
.filters button { flex:1; border:1px solid var(--border); background:#fff; border-radius:6px; padding:5px 0; font-size:12px; cursor:pointer; color:var(--muted); }
.filters button.active { border-color:var(--blue); color:var(--blue); background:#eff6ff; }
main { flex:1; min-width:0; }
.test { background:var(--card); border:1px solid var(--border); border-radius:10px; margin-bottom:10px; overflow:hidden; }
.test-head { display:flex; align-items:center; gap:10px; padding:12px 16px; cursor:pointer; }
.test-head:hover { background:#fafafa; }
.dot { width:10px; height:10px; border-radius:50%; flex-shrink:0; }
.dot.passed { background:var(--green); } .dot.failed,.dot.timedOut { background:var(--red); }
.dot.skipped { background:var(--gray); } .dot.interrupted { background:var(--amber); }
.test-title { flex:1; font-weight:500; }
.test-file { color:var(--muted); font-size:12px; }
.test-dur { color:var(--muted); font-size:12px; width:70px; text-align:right; }
.badge { font-size:11px; padding:2px 8px; border-radius:10px; }
.badge.passed { background:var(--green-bg); color:var(--green); }
.badge.failed,.badge.timedOut { background:var(--red-bg); color:var(--red); }
.badge.skipped { background:var(--gray-bg); color:var(--gray); }
.badge.interrupted { background:var(--amber-bg); color:var(--amber); }
.test-body { display:none; border-top:1px solid var(--border); padding:12px 16px; background:#fdfdfd; }
.test.open .test-body { display:block; }
.section { margin-bottom:14px; }
.section h4 { font-size:12px; color:var(--muted); margin-bottom:6px; font-weight:600; }
.step { padding:5px 0 5px 14px; border-left:2px solid var(--border); margin-left:6px; }
.step > .row { display:flex; gap:8px; align-items:baseline; }
.step .stitle { flex:1; }
.step .sdur { color:var(--muted); font-size:11px; }
.step.s-failed > .row .stitle { color:var(--red); }
.step .serr { color:var(--red); font-size:12px; white-space:pre-wrap; margin-top:3px; word-break:break-all; }
.hits { background:var(--amber-bg); border-radius:6px; padding:8px 12px; font-size:12px; }
.hits div { padding:2px 0; word-break:break-all; }
pre.err { background:var(--red-bg); color:#991b1b; border-radius:6px; padding:8px 12px; font-size:12px; white-space:pre-wrap; word-break:break-all; max-height:200px; overflow:auto; }
.attach video { max-width:480px; border-radius:6px; border:1px solid var(--border); }
.attach img { max-width:480px; border-radius:6px; border:1px solid var(--border); display:block; }
.attach a { color:var(--blue); font-size:12px; display:inline-block; margin-right:12px; }
.empty { color:var(--muted); text-align:center; padding:40px; }
@media (max-width:800px){ aside{display:none} .layout{padding:0 12px 12px} .cards{padding:12px} header{padding:16px} }
</style>
</head>
<body>
<header>
  <h1>🧪 自动化测试报告</h1>
  <div class="chips" id="env"></div>
</header>
<div class="cards" id="cards"></div>
<div class="layout">
  <aside>
    <div class="filters">
      <button data-f="all" class="active">全部</button>
      <button data-f="failed">失败</button>
      <button data-f="passed">通过</button>
    </div>
    <h3>路线分组</h3>
    <div id="groups"></div>
  </aside>
  <main id="list"></main>
</div>
<script>
const DATA = ${json};
const STATUS_LABEL = {passed:'通过',failed:'失败',timedOut:'超时',skipped:'跳过',interrupted:'中断'};
let curGroup = 'all', curFilter = 'all';

function fmtDur(ms){ return ms >= 1000 ? (ms/1000).toFixed(1)+'s' : ms+'ms'; }
function esc(s){ const d=document.createElement('div'); d.textContent=s; return d.innerHTML; }

function renderEnv(){
  const e = DATA.env;
  document.getElementById('env').innerHTML = [
    ['环境', e.baseURL], e.runId ? ['runId', e.runId] : null,
    ['项目', e.project], ['并发', e.workers],
    ['开始', e.startTime], ['结束', e.endTime], ['总耗时', fmtDur(e.duration)],
  ].filter(Boolean).map(([k,v]) => \`<span class="chip"><b>\${k}</b> \${esc(String(v))}</span>\`).join('');
}

function renderCards(){
  const s = DATA.stats;
  document.getElementById('cards').innerHTML = [
    ['总数', s.total, ''], ['通过', s.passed, 'pass'], ['失败', s.failed, 'fail'],
    ['跳过', s.skipped, 'skip'], ['通过率', s.passRate+'%', 'rate'], ['总耗时', fmtDur(DATA.env.duration), ''],
  ].map(([l,n,c]) => \`<div class="card \${c}"><div class="num">\${n}</div><div class="label">\${l}</div></div>\`).join('');
}

function visibleTests(){
  return DATA.tests.filter(t =>
    (curGroup === 'all' || t.group === curGroup) &&
    (curFilter === 'all' || (curFilter === 'failed' ? ['failed','timedOut','interrupted'].includes(t.status) : t.status === curFilter)));
}

function renderGroups(){
  const counts = {};
  for (const t of DATA.tests) counts[t.group] = (counts[t.group]||0)+1;
  const items = [['all','全部',DATA.tests.length], ...Object.entries(counts).map(([g,c])=>[g,g,c])];
  document.getElementById('groups').innerHTML = items.map(([k,l,c]) =>
    \`<div class="nav-item \${k===curGroup?'active':''}" data-g="\${esc(k)}"><span>\${esc(l)}</span><span class="cnt">\${c}</span></div>\`).join('');
  document.querySelectorAll('.nav-item').forEach(el => el.onclick = () => { curGroup = el.dataset.g; renderGroups(); renderList(); });
}

function renderSteps(steps){
  return steps.map(s => \`<div class="step s-\${s.status}">
    <div class="row"><span class="stitle">\${s.status==='failed'?'❌ ':'✓ '}\${esc(s.title)}</span><span class="sdur">\${fmtDur(s.duration)}</span></div>
    \${s.error ? \`<div class="serr">\${esc(s.error)}</div>\` : ''}
    \${s.steps.length ? renderSteps(s.steps) : ''}
  </div>\`).join('');
}

function renderAttach(a){
  if (a.contentType.startsWith('video/')) return \`<video src="\${a.path}" controls preload="metadata"></video>\`;
  if (a.contentType.startsWith('image/')) return \`<a href="\${a.path}" target="_blank"><img src="\${a.path}" loading="lazy"></a>\`;
  return \`<a href="\${a.path}" target="_blank">📎 \${esc(a.name)}</a>\`;
}

function renderList(){
  const tests = visibleTests();
  const main = document.getElementById('list');
  if (!tests.length){ main.innerHTML = '<div class="empty">无匹配用例</div>'; return; }
  main.innerHTML = tests.map(t => \`<div class="test" data-id="\${t.id}">
    <div class="test-head">
      <span class="dot \${t.status}"></span>
      <span class="test-title">\${esc(t.title)}</span>
      <span class="test-file">\${esc(t.file)}</span>
      <span class="test-dur">\${fmtDur(t.duration)}</span>
      <span class="badge \${t.status}">\${STATUS_LABEL[t.status]||t.status}</span>
    </div>
    <div class="test-body">
      \${t.steps.length ? \`<div class="section"><h4>步骤</h4>\${renderSteps(t.steps)}</div>\` : ''}
      \${t.hits.length ? \`<div class="section"><h4>审计命中记录</h4><div class="hits">\${t.hits.map(h=>\`<div>🎯 \${esc(h)}</div>\`).join('')}</div></div>\` : ''}
      \${t.errors.length ? \`<div class="section"><h4>错误</h4>\${t.errors.map(e=>\`<pre class="err">\${esc(e)}</pre>\`).join('')}</div>\` : ''}
      \${t.attachments.length ? \`<div class="section attach"><h4>附件</h4>\${t.attachments.map(renderAttach).join('')}</div>\` : ''}
    </div>
  </div>\`).join('');
  main.querySelectorAll('.test-head').forEach(h => h.onclick = () => h.parentElement.classList.toggle('open'));
}

document.querySelectorAll('.filters button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.filters button').forEach(x => x.classList.remove('active'));
  b.classList.add('active'); curFilter = b.dataset.f; renderList();
});

renderEnv(); renderCards(); renderGroups(); renderList();
</script>
</body>
</html>`;
}
