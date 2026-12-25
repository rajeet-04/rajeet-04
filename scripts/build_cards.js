#!/usr/bin/env node
// Builds the profile cards in assets/ as self-contained animated SVGs.
// GitHub shows README SVGs as images, so motion is CSS only: no scripts, no web fonts.
// The unanimated state of every element is its final state, which is what
// reduced-motion readers and static renderers see.
const fs = require('fs');
const path = require('path');

const LOGIN = 'rajeet-04';
const OUT = path.join(__dirname, '..', 'assets');
const W = 846;
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

// GitHub Primer colors, so the cards sit on the page like native UI.
const THEMES = {
  dark: { bg: '#0d1117', border: '#30363d', fg: '#e6edf3', muted: '#9198a1', grid: '#21262d', accent: '#3fb950', shine: '#aff5b4' },
  light: { bg: '#ffffff', border: '#d1d9e0', fg: '#1f2328', muted: '#59636e', grid: '#eaeef2', accent: '#1a7f37', shine: '#4ac26b' },
};

const token = process.env.GH_PAT || process.env.GITHUB_TOKEN;

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json.data;
}

async function fetchData() {
  const { user } = await gql(
    `query($login:String!){user(login:$login){
      createdAt followers{totalCount} pullRequests{totalCount} issues{totalCount}
    }}`,
    { login: LOGIN },
  );

  const repos = [];
  let cursor = null;
  do {
    const data = await gql(
      `query($login:String!,$cursor:String){user(login:$login){
        repositories(first:100,after:$cursor,ownerAffiliations:OWNER,isFork:false){
          pageInfo{hasNextPage endCursor}
          nodes{stargazerCount languages(first:20,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}}
        }
      }}`,
      { login: LOGIN, cursor },
    );
    const page = data.user.repositories;
    repos.push(...page.nodes);
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (cursor);

  // One calendar query per year since the account was opened. Commits back-dated
  // before that (there are some stamped 1970) are left out of totals and streaks.
  const now = new Date();
  const days = [];
  for (let y = new Date(user.createdAt).getUTCFullYear(); y <= now.getUTCFullYear(); y++) {
    const to = y === now.getUTCFullYear() ? now.toISOString() : `${y}-12-31T23:59:59Z`;
    days.push(...(await calendar(`${y}-01-01T00:00:00Z`, to)));
  }
  const yearAgo = new Date(now.getTime() - 364 * 864e5);
  const lastYear = await calendar(yearAgo.toISOString(), now.toISOString());

  return { user, repos, days, lastYear };
}

async function calendar(from, to) {
  const data = await gql(
    `query($login:String!,$from:DateTime!,$to:DateTime!){user(login:$login){
      contributionsCollection(from:$from,to:$to){contributionCalendar{weeks{contributionDays{date contributionCount}}}}
    }}`,
    { login: LOGIN, from, to },
  );
  return data.user.contributionsCollection.contributionCalendar.weeks.flatMap((w) =>
    w.contributionDays.map((d) => ({ date: d.date, n: d.contributionCount })),
  );
}

function streaks(days) {
  let longest = { len: 0 };
  let run = { len: 0 };
  for (const d of days) {
    run = d.n > 0 ? { len: run.len + 1, start: run.len ? run.start : d.date, end: d.date } : { len: 0 };
    if (run.len > longest.len) longest = run;
  }
  // Today may still be empty without breaking the streak.
  let i = days.length - 1;
  if (i >= 0 && days[i].n === 0) i--;
  const current = { len: 0 };
  for (; i >= 0 && days[i].n > 0; i--) {
    current.end = current.end || days[i].date;
    current.start = days[i].date;
    current.len++;
  }
  return { current, longest };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmt = (n) => n.toLocaleString('en-US');
const day = (iso, year) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', timeZone: 'UTC', ...(year && { year: 'numeric' }),
  });
const range = (s) => (s.len ? `${day(s.start)} to ${day(s.end, true)}` : 'No active streak');
const delay = (s) => `style="animation-delay:${s.toFixed(2)}s"`;

function card(t, height, label, body, css = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" role="img" aria-label="${esc(label)}">
<title>${esc(label)}</title>
<style>
text{font-family:${FONT};font-variant-numeric:tabular-nums}
.fg{fill:${t.fg}}.muted{fill:${t.muted}}.h{font-size:16px;font-weight:600}.s{font-size:13px}
.rise{animation:rise .7s cubic-bezier(.16,1,.3,1) backwards}
@keyframes rise{from{opacity:0;transform:translateY(10px)}}
${css}
@media (prefers-reduced-motion:reduce){*{animation:none!important}.loop{display:none}}
</style>
<rect x=".5" y=".5" width="${W - 1}" height="${height - 1}" rx="6" fill="${t.bg}" stroke="${t.border}"/>
${body}
</svg>
`;
}

// Rolling-digit counter. Each digit is a 0-9 strip behind a one-line window.
function counter(value, x, y, size, anchor, start) {
  const chars = fmt(value).split('');
  const cw = size * 0.6;
  const lh = Math.round(size * 1.2);
  const width = chars.reduce((sum, c) => sum + (c === ',' ? cw * 0.5 : cw), 0);
  let cx = anchor === 'middle' ? x - width / 2 : x;
  let i = 0;
  return chars.map((c) => {
    const w = c === ',' ? cw * 0.5 : cw;
    const at = cx;
    cx += w;
    const attrs = `font-size="${size}" font-weight="600" text-anchor="middle" class="fg"`;
    if (c === ',') return `<text x="${at + w / 2}" y="${y}" ${attrs}>,</text>`;
    const base = Math.round(size * 0.95);
    const strip = Array.from({ length: 20 }, (_, d) => `<text x="${w / 2}" y="${base + d * lh}" ${attrs}>${d % 10}</text>`).join('');
    const end = -(10 + Number(c)) * lh;
    const d = start + i++ * 0.09;
    return `<svg x="${at}" y="${y - base}" width="${w}" height="${lh}"><g class="roll" style="transform:translateY(${end}px);animation-delay:${d.toFixed(2)}s">${strip}</g></svg>`;
  }).join('');
}

function statsCard(t, data) {
  const { current, longest } = streaks(data.days);
  const year = data.lastYear.reduce((s, d) => s + d.n, 0);
  const all = data.days.reduce((s, d) => s + d.n, 0);
  const since = new Date(data.user.createdAt).getUTCFullYear();
  const stars = data.repos.reduce((s, r) => s + r.stargazerCount, 0);
  const small = [
    [all, `Contributions since ${since}`],
    [data.user.pullRequests.totalCount, 'Pull requests'],
    [data.user.issues.totalCount, 'Issues'],
    [stars, 'Stars earned'],
    [data.user.followers.totalCount, 'Followers'],
  ];
  const share = longest.len ? Math.min(current.len / longest.len, 1) : 0;
  const R = 56;
  const C = 2 * Math.PI * R;

  const body = `
<text x="32" y="40" class="fg h">GitHub stats</text>
<g>${counter(year, 32, 124, 58, 'start', 0.15)}</g>
<text x="32" y="152" class="muted s rise" ${delay(0.5)}>Contributions in the last 12 months</text>

<circle cx="448" cy="98" r="${R}" fill="none" stroke="${t.grid}" stroke-width="7"/>
${share ? `<circle class="ring" cx="448" cy="98" r="${R}" fill="none" stroke="${t.accent}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(C * share).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 448 98)"/>` : ''}
${counter(current.len, 448, 110, 36, 'middle', 0.45)}
<text x="448" y="180" text-anchor="middle" class="fg s rise" ${delay(0.7)}>Current streak, days</text>
<text x="448" y="199" text-anchor="middle" class="muted s rise" ${delay(0.8)}>${range(current)}</text>

${counter(longest.len, 702, 110, 36, 'middle', 0.6)}
<text x="702" y="180" text-anchor="middle" class="fg s rise" ${delay(0.85)}>Longest streak, days</text>
<text x="702" y="199" text-anchor="middle" class="muted s rise" ${delay(0.95)}>${range(longest)}</text>

<path d="M32 222H814" stroke="${t.border}"/>
${small.map(([v, label], i) => {
    const x = [32, 252, 420, 540, 700][i];
    return `<g class="rise" ${delay(0.9 + i * 0.09)}><text x="${x}" y="256" class="fg" font-size="20" font-weight="600">${fmt(v)}</text><text x="${x}" y="277" class="muted s">${label}</text></g>`;
  }).join('\n')}`;

  const label = `${fmt(year)} contributions in the last 12 months, current streak ${current.len} days, longest ${longest.len} days. ${small.map(([v, l]) => `${l}: ${fmt(v)}`).join(', ')}.`;
  return card(t, 298, label, body, `
.roll{animation:roll 1.8s cubic-bezier(.16,1,.3,1) backwards}
@keyframes roll{from{transform:translateY(0)}}
.ring{animation:ring 1.6s .5s cubic-bezier(.65,0,.35,1) backwards}
@keyframes ring{from{stroke-dasharray:0 ${C.toFixed(1)}}}`);
}

function languagesCard(t, data) {
  const bytes = new Map();
  for (const r of data.repos) {
    for (const { size, node } of r.languages.edges) {
      const l = bytes.get(node.name) || { name: node.name, color: node.color || t.muted, size: 0 };
      l.size += size;
      bytes.set(node.name, l);
    }
  }
  const sorted = [...bytes.values()].sort((a, b) => b.size - a.size);
  const total = sorted.reduce((s, l) => s + l.size, 0) || 1;
  const top = sorted.slice(0, 7);
  const rest = total - top.reduce((s, l) => s + l.size, 0);
  if (rest > 0) top.push({ name: 'Other', color: t.muted, size: rest });
  const pct = (l) => `${((100 * l.size) / total).toFixed(1)}%`;

  let x = 32;
  const bar = top.map((l, i) => {
    const w = (782 * l.size) / total;
    const seg = `<rect class="seg" x="${x.toFixed(2)}" y="60" width="${Math.max(w - 2, 1).toFixed(2)}" height="14" fill="${l.color}" style="transform-origin:${x.toFixed(2)}px 0;animation-delay:${(0.2 + i * 0.1).toFixed(2)}s"/>`;
    x += w;
    return seg;
  }).join('\n');

  const legend = top.map((l, i) => {
    const cx = 32 + (i % 4) * 200;
    const cy = 112 + Math.floor(i / 4) * 34;
    return `<g class="rise" ${delay(0.45 + i * 0.08)}><circle cx="${cx + 5}" cy="${cy - 5}" r="5" fill="${l.color}"/><text x="${cx + 18}" y="${cy}" font-size="14"><tspan class="fg" font-weight="600">${esc(l.name)}</tspan><tspan class="muted" dx="8">${pct(l)}</tspan></text></g>`;
  }).join('\n');

  const body = `
<text x="32" y="40" class="fg h">Top languages</text>
<text x="814" y="40" text-anchor="end" class="muted s">By bytes of code, forks excluded</text>
<clipPath id="bar"><rect x="32" y="60" width="782" height="14" rx="7"/></clipPath>
<g clip-path="url(#bar)">
${bar}
<rect class="loop sheen" x="-90" y="60" width="90" height="14" fill="url(#gloss)"/>
</g>
<linearGradient id="gloss"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
${legend}`;

  const label = `Top languages: ${top.map((l) => `${l.name} ${pct(l)}`).join(', ')}.`;
  return card(t, 172, label, body, `
.seg{animation:grow .8s cubic-bezier(.16,1,.3,1) backwards}
@keyframes grow{from{transform:scaleX(0)}}
.sheen{animation:sheen 6s 2s ease-in-out infinite}
@keyframes sheen{0%{transform:translateX(0)}35%,100%{transform:translateX(960px)}}`);
}

// view 'month': one point per day. view 'year': one point per week, 52 weeks ending today.
function activityCard(t, data, view = 'month') {
  const weekly = view === 'year';
  const days = weekly
    ? Array.from({ length: 52 }, (_, w) => {
        const week = data.lastYear.slice(-364).slice(w * 7, w * 7 + 7);
        return { date: week[0].date, n: week.reduce((s, d) => s + d.n, 0) };
      })
    : data.lastYear.slice(-31);
  const period = weekly ? '52 weeks' : `${days.length} days`;
  const month = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
  const peakText = (d) => (weekly ? `${fmt(d.n)} in the week of ${day(d.date)}` : `${fmt(d.n)} on ${day(d.date)}`);
  // X-axis: month names where a month starts, or every fifth day.
  const ticks = days.map((d, i) => {
    if (weekly) return i && month(d.date) !== month(days[i - 1].date) ? month(d.date) : '';
    return (days.length - 1 - i) % 5 === 0 ? day(d.date) : '';
  });
  const peak = Math.max(...days.map((d) => d.n), 1);
  // Round the axis up to four even steps.
  const mag = 10 ** Math.floor(Math.log10(peak / 4 || 1));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s * 4 >= peak));
  const top = step * 4;
  const X = (i) => 64 + (i * 750) / Math.max(days.length - 1, 1);
  const Y = (n) => 270 - (n / top) * 200;
  const pts = days.map((d, i) => [X(i), Y(d.n)]);
  const line = `M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`;
  const total = days.reduce((s, d) => s + d.n, 0);
  const best = days.reduce((a, d, i) => (d.n > days[a].n ? i : a), 0);
  const last = pts[pts.length - 1];
  // Points appear as the drawing line reaches them.
  const at = (i) => 0.3 + (2.2 * i) / days.length;

  const body = `
<text x="32" y="40" class="fg h">${weekly ? 'Contributions per week' : 'Contributions per day'}</text>
<text x="814" y="40" text-anchor="end" class="muted s">${fmt(total)} in the last ${period}</text>
${[0, 1, 2, 3, 4].map((i) => `<path d="M64 ${Y(i * step)}H814" stroke="${t.grid}"/><text x="52" y="${Y(i * step) + 4}" text-anchor="end" class="muted s">${fmt(i * step)}</text>`).join('\n')}
${ticks.map((label, i) => (label ? `<text x="${X(i)}" y="296" text-anchor="${i === days.length - 1 ? 'end' : 'middle'}" class="muted s">${label}</text>` : '')).join('')}
<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.accent}" stop-opacity=".32"/><stop offset="1" stop-color="${t.accent}" stop-opacity="0"/></linearGradient>
<clipPath id="wipe"><rect class="wipe" x="64" y="60" width="750" height="211"/></clipPath>
<path d="${line}L814 270L64 270Z" fill="url(#fade)" clip-path="url(#wipe)"/>
<path class="draw" d="${line}" pathLength="100" fill="none" stroke="${t.accent}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
<path class="loop comet" d="${line}" pathLength="100" fill="none" stroke="${t.shine}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="6 200" stroke-dashoffset="6"/>
${pts.map(([x, y], i) => `<circle class="dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="${t.bg}" stroke="${t.accent}" stroke-width="2" ${delay(at(i))}/>`).join('\n')}
<circle class="loop ping" cx="${last[0]}" cy="${last[1].toFixed(1)}" r="4" fill="none" stroke="${t.accent}" stroke-width="2" opacity="0" style="transform-origin:${last[0]}px ${last[1].toFixed(1)}px"/>
${days[best].n ? `<text class="fg s rise" x="${Math.min(Math.max(X(best), 150), 720)}" y="${Y(days[best].n) - 12}" text-anchor="middle" font-weight="600" ${delay(at(best) + 0.2)}>${peakText(days[best])}</text>` : ''}`;

  const label = `${fmt(total)} contributions in the last ${period}, peaking at ${peakText(days[best])}.`;
  return card(t, 316, label, body, `
.draw{stroke-dasharray:100;animation:draw 2.2s .3s linear backwards}
@keyframes draw{from{stroke-dashoffset:100}}
.wipe{transform-origin:64px 0;animation:wipe 2.2s .3s linear backwards}
@keyframes wipe{from{transform:scaleX(0)}}
.dot{animation:pop .35s ease-out backwards}
@keyframes pop{from{opacity:0}}
.comet{animation:comet 7s 3s linear infinite backwards}
@keyframes comet{0%{stroke-dashoffset:6}45%,100%{stroke-dashoffset:-100}}
.ping{animation:ping 2.4s 2.5s ease-out infinite}
@keyframes ping{0%{opacity:.9;transform:scale(1)}70%,100%{opacity:0;transform:scale(3.2)}}`);
}

function headerCard(t) {
  const roles = ['Robotics and AI engineer', 'Full-stack intern at tautomatic.ai', 'Android developer'];
  const slot = 3;
  // Dot field on the right; a brightness wave crosses it diagonally.
  let dots = '';
  for (let c = 0; c < 16; c++) {
    for (let r = 0; r < 7; r++) {
      const cx = 512 + c * 20;
      const cy = 30 + r * 20;
      dots += `<circle cx="${cx}" cy="${cy}" r="2" fill="${t.grid}"/><circle class="loop wave" cx="${cx}" cy="${cy}" r="3" fill="${t.accent}" opacity="0" ${delay((c + r) * 0.12)}/>`;
    }
  }
  const body = `
${dots}
<clipPath id="name"><rect class="reveal" x="32" y="30" width="460" height="70"/></clipPath>
<g clip-path="url(#name)"><text x="32" y="82" class="fg" font-size="48" font-weight="700">Rajeet Ash</text></g>
${roles.map((r, i) => `<text x="33" y="126" class="muted role${i ? ' later' : ''}" font-size="20" ${delay(i * slot)}>${r}</text>`).join('\n')}`;
  return card(t, 180, 'Rajeet Ash. Robotics and AI engineer, full-stack engineer intern at tautomatic.ai, Android developer.', body, `
.reveal{transform-origin:32px 0;animation:wipe 1.1s .2s cubic-bezier(.65,0,.35,1) backwards}
@keyframes wipe{from{transform:scaleX(0)}}
.later{opacity:0}
.role{animation:role ${roles.length * slot}s cubic-bezier(.16,1,.3,1) infinite both}
@keyframes role{0%{opacity:0;transform:translateY(14px)}6%,30%{opacity:1;transform:translateY(0)}34%,100%{opacity:0;transform:translateY(-14px)}}
.wave{animation:wave 5s ease-in-out infinite}
@keyframes wave{0%,30%,100%{opacity:0}12%{opacity:.85}}`);
}

async function main() {
  if (!token) throw new Error('Set GH_PAT or GITHUB_TOKEN.');
  const data = await fetchData();
  fs.mkdirSync(OUT, { recursive: true });
  const cards = { header: headerCard, stats: statsCard, languages: languagesCard, activity: activityCard,
    'activity-year': (t, d) => activityCard(t, d, 'year') };
  for (const [name, build] of Object.entries(cards)) {
    for (const [theme, t] of Object.entries(THEMES)) {
      fs.writeFileSync(path.join(OUT, `${name}-${theme}.svg`), build(t, data));
    }
  }
  console.log('Cards written to', OUT);
}

main().catch((err) => {
  // Exit non-zero and leave the previous cards in place.
  console.error(err.message || err);
  process.exit(1);
});
