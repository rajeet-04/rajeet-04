#!/usr/bin/env node
// Writes the featured projects and repository index into README.md.
// Only public, own (non-fork) repositories are listed. Grouping and blurbs live in repos.json;
// a new repository lands under "More" until it is added there.
const fs = require('fs');
const path = require('path');
const config = require('./repos.json');

const LOGIN = 'rajeet-04';
const README = path.join(__dirname, '..', 'README.md');
const token = process.env.GH_PAT || process.env.GITHUB_TOKEN;

async function fetchRepos() {
  const all = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`https://api.github.com/users/${LOGIN}/repos?type=owner&per_page=100&page=${page}`, {
      headers: { 'User-Agent': 'profile-repos', ...(token && { Authorization: `Bearer ${token}` }) },
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
    const batch = await res.json();
    all.push(...batch);
    if (batch.length < 100) return all.filter((r) => !r.private && !r.fork);
  }
}

const cell = (s) => String(s || '').replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/\s+/g, ' ').trim();
const about = (r) => cell(config.about[r.name] || r.description);
const meta = (r) => [r.language, r.stargazers_count && `${r.stargazers_count} ★`, r.archived && 'archived'].filter(Boolean).join(' · ');

function featured(byName) {
  const items = config.featured.map((n) => byName.get(n)).filter(Boolean);
  const td = (r) => `<td width="50%" valign="top">\n<a href="${r.html_url}"><b>${r.name}</b></a><br>\n${about(r)}<br>\n<sub>${meta(r)}</sub>\n</td>`;
  let rows = '';
  for (let i = 0; i < items.length; i += 2) rows += `<tr>\n${items.slice(i, i + 2).map(td).join('\n')}\n</tr>\n`;
  return `<table>\n${rows}</table>`;
}

function index(repos, byName) {
  const used = new Set([...config.featured, ...config.hidden]);
  const groups = Object.entries(config.groups).map(([title, names]) => {
    names.forEach((n) => used.add(n));
    return [title, names.map((n) => byName.get(n)).filter(Boolean)];
  });
  const more = repos.filter((r) => !used.has(r.name)).sort((a, b) => b.pushed_at.localeCompare(a.pushed_at));
  groups.push(['More', more]);
  return groups.filter(([, list]) => list.length).map(([title, list]) => {
    const rows = list.map((r) => `| [${r.name}](${r.html_url}) | ${about(r)} | ${meta(r)} |`).join('\n');
    return `<details>\n<summary><b>${title}</b> (${list.length})</summary>\n\n| Repository | What it is | Language |\n| --- | --- | --- |\n${rows}\n\n</details>`;
  }).join('\n\n');
}

function replace(text, tag, body) {
  const start = `<!-- ${tag}_START -->`;
  const end = `<!-- ${tag}_END -->`;
  const a = text.indexOf(start);
  const b = text.indexOf(end);
  if (a === -1 || b === -1) throw new Error(`Markers for ${tag} not found in README.md`);
  return `${text.slice(0, a + start.length)}\n${body}\n${text.slice(b)}`;
}

async function main() {
  const repos = await fetchRepos();
  const byName = new Map(repos.map((r) => [r.name, r]));
  let readme = fs.readFileSync(README, 'utf8');
  readme = replace(readme, 'FEATURED', featured(byName));
  readme = replace(readme, 'REPO_TABLE', index(repos, byName));
  fs.writeFileSync(README, readme);
  console.log(`README.md updated with ${repos.length} public repositories.`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
