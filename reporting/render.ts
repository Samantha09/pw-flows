/** 渲染单文件 HTML 报告：数据内嵌 + 内联 CSS/JS，离线双击即开。
 *  增强可视化：测试结果环形图、分组堆叠柱状图、步骤成功率、步骤耗时条形图。
 */
import type { ReportData, ReportStep } from './types';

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
  /* 经 validate_palette.js 校验的分类/状态色（通过-绿/失败-红/跳过-琥珀/信息-蓝） */
  --green:#0ca30c; --green-bg:#dcfce7; --red:#d03b3b; --red-bg:#fee2e2;
  --amber:#b47a00; --amber-bg:#fef3c7; --blue:#2a78d6; --blue-bg:#dbeafe;
  --gray:#9ca3af; --gray-bg:#f3f4f6;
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
.card.skip .num { color:var(--amber); } .card.rate .num { color:var(--blue); }

.charts { display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:16px; padding:0 32px 20px; }
.chart-card { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:16px; }
.chart-card h3 { font-size:13px; font-weight:600; color:var(--text); margin-bottom:12px; }
.chart-card svg { width:100%; height:auto; display:block; }
.chart-card .chart-desc { font-size:12px; color:var(--muted); margin-top:8px; }

.layout { display:flex; gap:16px; padding:0 32px 32px; align-items:flex-start; }
aside { width:220px; flex-shrink:0; background:var(--card); border:1px solid var(--border); border-radius:10px; padding:12px; position:sticky; top:16px; }
aside h3 { font-size:12px; color:var(--muted); margin:8px 8px 6px; text-transform:uppercase; }
.nav-item { display:flex; justify-content:space-between; align-items:center; padding:7px 10px; border-radius:6px; cursor:pointer; font-size:13px; }
.nav-item:hover { background:var(--gray-bg); }
.nav-item.active { background:var(--blue-bg); color:var(--blue); font-weight:600; }
.nav-item .cnt { background:var(--gray-bg); border-radius:10px; padding:0 8px; font-size:11px; color:var(--muted); }
.nav-item.active .cnt { background:#fff; color:var(--blue); }
.filters { display:flex; gap:6px; margin-bottom:8px; }
.filters button { flex:1; border:1px solid var(--border); background:#fff; border-radius:6px; padding:5px 0; font-size:12px; cursor:pointer; color:var(--muted); }
.filters button.active { border-color:var(--blue); color:var(--blue); background:var(--blue-bg); }
main { flex:1; min-width:0; }
.test { background:var(--card); border:1px solid var(--border); border-radius:10px; margin-bottom:10px; overflow:hidden; }
.test-head { display:flex; align-items:center; gap:10px; padding:12px 16px; cursor:pointer; }
.test-head:hover { background:#fafafa; }
.dot { width:10px; height:10px; border-radius:50%; flex-shrink:0; }
.dot.passed { background:var(--green); } .dot.failed,.dot.timedOut { background:var(--red); }
.dot.skipped { background:var(--amber); } .dot.interrupted { background:var(--gray); }
.test-title { flex:1; font-weight:500; }
.test-file { color:var(--muted); font-size:12px; }
.test-dur { color:var(--muted); font-size:12px; width:70px; text-align:right; }
.badge { font-size:11px; padding:2px 8px; border-radius:10px; }
.badge.passed { background:var(--green-bg); color:var(--green); }
.badge.failed,.badge.timedOut { background:var(--red-bg); color:var(--red); }
.badge.skipped { background:var(--amber-bg); color:var(--amber); }
.badge.interrupted { background:var(--gray-bg); color:var(--gray); }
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
.tooltip {
  position:absolute; background:rgba(31,41,55,.92); color:#fff; font-size:12px;
  padding:6px 10px; border-radius:6px; pointer-events:none; opacity:0; transition:opacity .12s;
  white-space:pre-line; z-index:100; box-shadow:0 4px 12px rgba(0,0,0,.15);
}
@media (max-width:800px){ aside{display:none} .layout{padding:0 12px 12px} .cards{padding:12px} .charts{padding:0 12px 12px} header{padding:16px} }
</style>
</head>
<body>
<header>
  <h1>🧪 自动化测试报告</h1>
  <div class="chips" id="env"></div>
</header>
<div class="cards" id="cards"></div>
<div class="charts" id="charts"></div>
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
<div class="tooltip" id="tip"></div>
<script>
const DATA = ${json};
const STATUS_LABEL = {passed:'通过',failed:'失败',timedOut:'超时',skipped:'跳过',interrupted:'中断'};
const COLORS = {
  passed: '#0ca30c',
  failed: '#d03b3b',
  timedOut: '#d03b3b',
  skipped: '#b47a00',
  interrupted: '#9ca3af',
  info: '#2a78d6',
  grid: '#e5e7eb',
  text: '#6b7280'
};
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

/* ============ 图表 ============ */
function setTip(el, html, x, y){
  const tip = document.getElementById('tip');
  if (!html){ tip.style.opacity='0'; return; }
  tip.innerHTML = html;
  const rect = document.body.getBoundingClientRect();
  tip.style.left = Math.min(x+12, rect.width-tip.offsetWidth-8)+'px';
  tip.style.top = Math.max(y-8-tip.offsetHeight, 8)+'px';
  tip.style.opacity='1';
}

function svgWrap(w, h, title, content, desc){
  return \`<div class="chart-card">
    <h3>\${esc(title)}</h3>
    <svg viewBox="0 0 \${w} \${h}" preserveAspectRatio="xMidYMid meet">\${content}</svg>
    \${desc ? \`<div class="chart-desc">\${esc(desc)}</div>\` : ''}
  </div>\`;
}

/** 1. 结果概览环形图 */
function donutChart(){
  const s = DATA.stats;
  const rows = [
    {k:'passed', v:s.passed, label:'通过'},
    {k:'failed', v:s.failed, label:'失败'},
    {k:'skipped', v:s.skipped, label:'跳过'}
  ].filter(r => r.v > 0);
  if (!rows.length) return '';
  const total = rows.reduce((a,b)=>a+b.v,0);
  const size=220, cx=size/2, cy=size/2+8, r=70, lw=28;
  let acc = -Math.PI/2;
  let paths='', legend='';
  rows.forEach((row,i)=>{
    const frac = row.v/total;
    const ang = frac * Math.PI*2;
    const x1 = cx + r*Math.cos(acc);
    const y1 = cy + r*Math.sin(acc);
    const x2 = cx + r*Math.cos(acc+ang);
    const y2 = cy + r*Math.sin(acc+ang);
    const large = ang > Math.PI ? 1 : 0;
    const d = \`M \${x1} \${y1} A \${r} \${r} 0 \${large} 1 \${x2} \${y2}\`;
    const color = COLORS[row.k];
    paths += \`<path d="\${d}" fill="none" stroke="\${color}" stroke-width="\${lw}" stroke-linecap="round"
      data-tip="\${esc(row.label)}: \${row.v} (\${Math.round(frac*100)}%)"
      onmouseenter="setTip(this, this.dataset.tip, event.clientX, event.clientY)"
      onmousemove="setTip(this, this.dataset.tip, event.clientX, event.clientY)"
      onmouseleave="setTip(this)"/>\`;
    const ly = 24 + i*18;
    legend += \`<rect x="\${size-92}" y="\${ly-8}" width="10" height="10" rx="2" fill="\${color}"/><text x="\${size-78}" y="\${ly}" font-size="11" fill="var(--text)">\${esc(row.label)} \${row.v}</text>\`;
    acc += ang;
  });
  const center = \`<text x="\${cx}" y="\${cy-4}" text-anchor="middle" font-size="28" font-weight="700" fill="var(--text)">\${s.passRate}%</text>
    <text x="\${cx}" y="\${cy+14}" text-anchor="middle" font-size="11" fill="var(--muted)">通过率</text>\`;
  return svgWrap(size, size+20, '测试结果分布', paths+legend+center, \`共 \${s.total} 条用例，通过 \${s.passed} / 失败 \${s.failed} / 跳过 \${s.skipped}\`);
}

/** 2. 分组堆叠柱状图 */
function groupBarChart(){
  const groups = {};
  DATA.tests.forEach(t => {
    const g = groups[t.group] || (groups[t.group]={passed:0,failed:0,skipped:0,total:0});
    g.total++;
    if (['failed','timedOut','interrupted'].includes(t.status)) g.failed++;
    else if (t.status==='skipped') g.skipped++;
    else g.passed++;
  });
  const names = Object.keys(groups);
  if (!names.length) return '';
  const W=420, H=260, m={t:20,r:20,b:80,l:44};
  const max = Math.max(...Object.values(groups).map(g=>g.total), 1);
  const bw = (W-m.l-m.r)/names.length * 0.6;
  const gap = (W-m.l-m.r)/names.length * 0.4;
  let bars='', labels='', grid='';
  // 网格线
  for (let i=0;i<=4;i++){
    const y = m.t + (H-m.t-m.b)*(1-i/4);
    grid += \`<line x1="\${m.l}" y1="\${y}" x2="\${W-m.r}" y2="\${y}" stroke="\${COLORS.grid}" stroke-dasharray="2,2"/>
      <text x="\${m.l-6}" y="\${y+3}" text-anchor="end" font-size="10" fill="\${COLORS.text}">\${Math.round(max*i/4)}</text>\`;
  }
  names.forEach((name,i)=>{
    const g = groups[name];
    const x = m.l + i*(bw+gap) + gap/2;
    let y = H-m.b;
    const stack = [
      {k:'passed', v:g.passed, c:COLORS.passed, l:'通过'},
      {k:'failed', v:g.failed, c:COLORS.failed, l:'失败'},
      {k:'skipped', v:g.skipped, c:COLORS.skipped, l:'跳过'}
    ];
    stack.forEach(seg=>{
      if (!seg.v) return;
      const h = (seg.v/max)*(H-m.t-m.b);
      bars += \`<rect x="\${x}" y="\${y-h}" width="\${bw}" height="\${h}" fill="\${seg.c}" rx="2"
        data-tip="\${esc(name)} · \${seg.l}: \${seg.v}"
        onmouseenter="setTip(this, this.dataset.tip, event.clientX, event.clientY)"
        onmousemove="setTip(this, this.dataset.tip, event.clientX, event.clientY)"
        onmouseleave="setTip(this)"/>\`;
      y -= h;
    });
    labels += \`<text x="\${x+bw/2}" y="\${H-m.b+14}" text-anchor="end" transform="rotate(25 \${x+bw/2} \${H-m.b+14})" font-size="10" fill="var(--text)">\${esc(name.length>8?name.slice(0,8)+'...':name)}</text>\`;
  });
  return svgWrap(W, H, '各路线分组用例分布', grid+bars+labels, '按路线分组统计用例数与通过/失败/跳过分布');
}

/** 收集所有 test.step 步骤（扁平化到任意层级） */
function flatSteps(){
  const walk = (steps, out=[]) => {
    steps.forEach(s => { out.push(s); walk(s.steps, out); });
    return out;
  };
  return DATA.tests.flatMap(t => walk(t.steps));
}

/** 3. 步骤成功率柱状图 */
function stepSuccessChart(){
  // 只统计有子步骤的父步骤（视为一个阶段）
  const stages = {};
  DATA.tests.forEach(t => {
    t.steps.forEach(s => {
      const st = stages[s.title] || {title:s.title, total:0, passed:0, failed:0};
      st.total++;
      if (s.status==='failed') st.failed++; else st.passed++;
      stages[s.title] = st;
    });
  });
  const rows = Object.values(stages).filter(s => s.total>0).sort((a,b)=>b.total-a.total).slice(0,8);
  if (!rows.length) return '';
  const W=420, H=260, m={t:20,r:40,b:80,l:140};
  const max = 100;
  let bars='', labels='', grid='';
  for (let i=0;i<=4;i++){
    const x = m.l + (W-m.l-m.r)*(i/4);
    grid += \`<line x1="\${x}" y1="\${m.t}" x2="\${x}" y2="\${H-m.b}" stroke="\${COLORS.grid}" stroke-dasharray="2,2"/>
      <text x="\${x}" y="\${H-m.b+16}" text-anchor="middle" font-size="10" fill="\${COLORS.text}">\${i*25}%</text>\`;
  }
  const bh = (H-m.t-m.b)/rows.length * 0.65;
  const gap = (H-m.t-m.b)/rows.length * 0.35;
  rows.forEach((row,i)=>{
    const rate = row.total ? Math.round((row.passed/row.total)*100) : 0;
    const y = m.t + i*(bh+gap) + gap/2;
    const w = (rate/max)*(W-m.l-m.r);
    const color = rate===100 ? COLORS.passed : rate>=80 ? '#2a78d6' : COLORS.failed;
    bars += \`<rect x="\${m.l}" y="\${y}" width="\${w}" height="\${bh}" fill="\${color}" rx="2"
      data-tip="\${esc(row.title)}: \${rate}% (\${row.passed}/\${row.total})"
      onmouseenter="setTip(this, this.dataset.tip, event.clientX, event.clientY)"
      onmousemove="setTip(this, this.dataset.tip, event.clientX, event.clientY)"
      onmouseleave="setTip(this)"/>\`;
    bars += \`<text x="\${m.l+w+4}" y="\${y+bh/2+4}" font-size="10" fill="var(--muted)">\${rate}%</text>\`;
    labels += \`<text x="\${m.l-8}" y="\${y+bh/2+4}" text-anchor="end" font-size="11" fill="var(--text)">\${esc(row.title.length>16?row.title.slice(0,16)+'...':row.title)}</text>\`;
  });
  return svgWrap(W, H, '主要步骤成功率', grid+bars+labels, '统计各主步骤（test.step）在所有用例中的成功率');
}

/** 4. 步骤耗时 TOP 条形图 */
function stepDurationChart(){
  const steps = flatSteps().filter(s => s.duration > 0)
    .sort((a,b)=>b.duration-a.duration).slice(0,10);
  if (!steps.length) return '';
  const W=420, H=280, m={t:20,r:60,b:20,l:180};
  const max = Math.max(...steps.map(s=>s.duration), 1);
  let bars='', labels='', grid='';
  for (let i=0;i<=4;i++){
    const x = m.l + (W-m.l-m.r)*(i/4);
    grid += \`<line x1="\${x}" y1="\${m.t}" x2="\${x}" y2="\${H-m.b}" stroke="\${COLORS.grid}" stroke-dasharray="2,2"/>
      <text x="\${x}" y="\${H-m.b+14}" text-anchor="middle" font-size="10" fill="\${COLORS.text}">\${fmtDur(Math.round(max*i/4))}</text>\`;
  }
  const bh = (H-m.t-m.b)/steps.length * 0.6;
  const gap = (H-m.t-m.b)/steps.length * 0.4;
  steps.forEach((s,i)=>{
    const y = m.t + i*(bh+gap) + gap/2;
    const w = (s.duration/max)*(W-m.l-m.r);
    const color = s.status==='failed' ? COLORS.failed : COLORS.info;
    bars += \`<rect x="\${m.l}" y="\${y}" width="\${w}" height="\${bh}" fill="\${color}" rx="2"
      data-tip="\${esc(s.title)}: \${fmtDur(s.duration)}"
      onmouseenter="setTip(this, this.dataset.tip, event.clientX, event.clientY)"
      onmousemove="setTip(this, this.dataset.tip, event.clientX, event.clientY)"
      onmouseleave="setTip(this)"/>\`;
    bars += \`<text x="\${m.l+w+4}" y="\${y+bh/2+4}" font-size="10" fill="var(--muted)">\${fmtDur(s.duration)}</text>\`;
    labels += \`<text x="\${m.l-8}" y="\${y+bh/2+4}" text-anchor="end" font-size="11" fill="var(--text)">\${esc(s.title.length>18?s.title.slice(0,18)+'...':s.title)}</text>\`;
  });
  return svgWrap(W, H, '最耗时步骤 TOP10', grid+bars+labels, '按 test.step 耗时降序排列，失败步骤以红色标注');
}

function renderCharts(){
  const charts = [donutChart(), groupBarChart(), stepSuccessChart(), stepDurationChart()].filter(Boolean);
  document.getElementById('charts').innerHTML = charts.join('');
}

document.querySelectorAll('.filters button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.filters button').forEach(x => x.classList.remove('active'));
  b.classList.add('active'); curFilter = b.dataset.f; renderList();
});

renderEnv(); renderCards(); renderCharts(); renderGroups(); renderList();
</script>
</body>
</html>`;
}
