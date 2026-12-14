import { mkdir, writeFile, readFile, cp, rm } from 'node:fs/promises';

const cfg = JSON.parse(await readFile('config.json', 'utf8'));
const API = 'https://api.are.na/v3/channels/';
const UA = { 'User-Agent': `djc-site/1.0 (+${cfg.site})` };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Anonymous requests are limited to 30 a minute, so go one at a time, a little under that
// pace. If Are.na still says "slow down" (429), wait as long as it asks and try again.
const GAP = Number(process.env.ARENA_GAP_MS ?? 2200);
let last = 0;
async function get(path, tries = 0) {
  const wait = last + GAP - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  const r = await fetch(API + path, { headers: UA });
  if (r.status === 429 && tries < 6) {
    const asked = Number(r.headers.get('retry-after')) * 1000 || 0;
    const reset = Number(r.headers.get('x-ratelimit-reset')) * 1000 - Date.now() || 0;
    const pause = Math.min(Math.max(asked, reset, 5000) + 1000, 90000);
    console.log(`Are.na asked us to slow down; waiting ${Math.round(pause / 1000)}s`);
    await sleep(pause);
    return get(path, tries + 1);
  }
  if (!r.ok) throw new Error(`Are.na returned ${r.status} for ${path}`);
  return r.json();
}
// Reads every page of a channel, 100 blocks at a time
async function contents(slug) {
  const all = [];
  console.log(`Reading ${slug}`);
  for (let page = 1; ; page++) {
    const j = await get(`${encodeURIComponent(slug)}/contents?per=100&page=${page}&sort=position_desc`);
    all.push(...j.data);
    if (!j.meta?.has_more_pages) return all;
  }
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const slugify = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'untitled';
const clean = t => String(t ?? '').replace(/^djc\s*\/\s*/i, '');
const desc = o => o.description?.plain || o.description?.markdown || '';
const firstLine = s => s.split('\n')[0];
const date = d => d ? new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '';
const childSlug = c => c.slug ?? c.id;

const out = 'dist';
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp('style.css', `${out}/style.css`);
await cp('site.js', `${out}/site.js`);

const navLinks = [['Work', ''], cfg.about && ['About', 'about/'], cfg.blog && ['Blog', 'blog/'], cfg.resources && ['Resources', 'resources/']].filter(Boolean);

// Every page goes through here; the path depth decides how far up the shared files are
async function write(path, { title, body }) {
  const root = path ? '../'.repeat(path.split('/').length) : '';
  const nav = `<nav><a href="${root}">${esc(cfg.name)}</a>${navLinks.map(([n, h]) => `<a href="${root}${h}">${n}</a>`).join('')}</nav>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${root}style.css"></head>
<body>${nav}${typeof body === 'function' ? body(root) : body}<script src="${root}site.js"></script></body></html>`;
  await mkdir(`${out}/${path}`, { recursive: true });
  await writeFile(`${out}/${path}/index.html`, html);
}

// Images and video stay on Are.na's servers; pages only link to them
function block(b, first) {
  if (b.type === 'Text') return `<div class="text">${b.content?.html || ''}</div>`;
  const cap = desc(b);
  const poster = b.image?.large?.src || b.image?.src;
  let media = '';
  if ((b.attachment?.content_type || '').startsWith('video'))
    media = `<video src="${esc(b.attachment.url)}" ${poster ? `poster="${esc(poster)}"` : ''} muted loop playsinline autoplay></video>`;
  else if (b.type === 'Embed' && b.embed?.html) media = b.embed.html;
  else if (poster) media = `<img src="${esc(poster)}" alt="${esc(b.image.alt_text || cap)}"${first ? '' : ' loading="lazy"'}>`;
  else return '';
  return `<figure>${media}${cap ? `<figcaption>${esc(cap)}</figcaption>` : ''}</figure>`;
}

// ---------- Work ----------
// A channel listed inside another already carries its title and description,
// so only channels named directly in the config need a separate lookup
const projectInfo = new Map((cfg.projects || []).map(s => [s, null]));
if (cfg.work) for (const c of (await contents(cfg.work)).filter(b => b.type === 'Channel')) projectInfo.set(childSlug(c), c);

const projects = [];
for (const [slug, info] of projectInfo) {
  const ch = info ?? await get(slug);
  const items = await contents(slug);
  const title = clean(ch.title), path = `work/${slugify(title)}`;
  const cover = items.find(b => b.image)?.image;
  projects.push({ title, path, lead: firstLine(desc(ch)), cover: cover?.large?.src || cover?.src });
  await write(path, { title: `${title} | ${cfg.name}`, body:
    `<header><h1>${esc(title)}</h1><p class="lead">${esc(firstLine(desc(ch)))}</p></header>` +
    `<main data-layout>${items.map((b, i) => block(b, !i)).filter(Boolean).join('')}</main>` });
}
await write('', { title: cfg.name, body: root =>
  `<header><h1>${esc(cfg.name)}</h1></header><div class="projects">${projects.map(p =>
    `<a href="${root}${p.path}/">${p.cover ? `<img src="${esc(p.cover)}" alt="">` : ''}<h2>${esc(p.title)}</h2><p>${esc(p.lead)}</p></a>`).join('')}</div>` });

// ---------- About: photo, bio, downloads, social links ----------
if (cfg.about) {
  const items = await contents(cfg.about);
  const photo = items.find(b => b.type === 'Image');
  const bio = items.filter(b => b.type === 'Text').map(b => b.content?.html || '').join('');
  const files = items.filter(b => b.type === 'Attachment' && b.attachment?.url);
  const links = items.filter(b => b.type === 'Link' && b.source?.url);
  await write('about', { title: `About | ${cfg.name}`, body:
    `<header><h1>About</h1></header>
<div class="about">${photo ? `<img src="${esc(photo.image.large?.src || photo.image.src)}" alt="${esc(photo.image.alt_text || desc(photo) || 'Portrait')}">` : ''}<div class="text">${bio}</div></div>
${files.length ? `<ul class="list">${files.map(b => `<li><a href="${esc(b.attachment.url)}">${esc(b.title || b.attachment.filename || 'Download')}</a>${desc(b) ? `<p>${esc(desc(b))}</p>` : ''}</li>`).join('')}</ul>` : ''}
${links.length ? `<ul class="list">${links.map(b => `<li><a href="${esc(b.source.url)}">${esc(b.title || b.source.title || b.source.url)}</a></li>`).join('')}</ul>` : ''}` });
}

// ---------- Blog: each Text block is a post ----------
if (cfg.blog) {
  const posts = (await contents(cfg.blog)).filter(b => b.type === 'Text');
  const used = new Set();
  const list = posts.map(b => {
    let s = slugify(b.title || b.id);
    if (used.has(s)) s += '-' + b.id;
    used.add(s);
    return { b, s };
  });
  for (const { b, s } of list)
    await write(`blog/${s}`, { title: `${b.title || 'Post'} | ${cfg.name}`, body:
      `<header><h1>${esc(b.title)}</h1><p class="lead">${esc(date(b.created_at))}</p></header><article class="post">${b.content?.html || ''}</article>` });
  await write('blog', { title: `Blog | ${cfg.name}`, body:
    `<header><h1>Blog</h1></header><ul class="list">${list.map(({ b, s }) =>
      `<li><a href="${s}/">${esc(b.title || 'Untitled')}</a><time>${esc(date(b.created_at))}</time></li>`).join('')}</ul>` });
}

// ---------- Resources: a tree of channels, one page each ----------
if (cfg.resources) {
  const seen = new Set(); // channels can be connected in loops
  async function walk(slug, trail, info) {
    if (seen.has(slug) || trail.length > 4) return;
    seen.add(slug);
    const ch = info ?? await get(slug);
    const items = await contents(slug);
    const isRoot = !trail.length;
    const title = isRoot ? 'Resources' : clean(ch.title);
    const path = isRoot ? 'resources' : `${trail.at(-1).path}/${slugify(title)}`;
    const here = { title, path };
    const subs = items.filter(b => b.type === 'Channel');
    const entries = items.filter(b => (b.type === 'Link' && b.source?.url) || (b.type === 'Attachment' && b.attachment?.url));
    const pics = items.filter(b => b.type === 'Image');
    const notes = items.filter(b => b.type === 'Text');
    const crumbs = [...trail, here];
    await write(path, { title: `${title} | ${cfg.name}`, body: root =>
      `<header>${trail.length ? `<p class="crumbs">${crumbs.slice(0, -1).map(c => `<a href="${root}${c.path}/">${esc(c.title)}</a>`).join(' / ')}</p>` : ''}
<h1>${esc(title)}</h1>${desc(ch) ? `<p class="lead">${esc(firstLine(desc(ch)))}</p>` : ''}</header>
${subs.length ? `<ul class="list sections">${subs.map(c => { const t = clean(c.title); return `<li><a href="${root}${path}/${slugify(t)}/">${esc(t)}</a>${desc(c) ? `<p>${esc(firstLine(desc(c)))}</p>` : ''}</li>`; }).join('')}</ul>` : ''}
${notes.map(b => `<div class="text">${b.content?.html || ''}</div>`).join('')}
${entries.length > 8 ? `<input class="filter" type="search" placeholder="Filter ${entries.length} entries" aria-label="Filter entries" data-filter>` : ''}
${entries.length ? `<ul class="list entries">${entries.map(b => {
  const url = b.source?.url || b.attachment.url;
  return `<li><a href="${esc(url)}">${esc(b.title || b.source?.title || b.attachment?.filename || url)}</a>${desc(b) ? `<p>${esc(desc(b))}</p>` : ''}</li>`;
}).join('')}</ul>` : ''}
${pics.length ? `<div class="thumbs">${pics.map(b => `<figure><img src="${esc(b.image.large?.src || b.image.src)}" alt="${esc(b.image.alt_text || desc(b))}" loading="lazy">${desc(b) ? `<figcaption>${esc(desc(b))}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}` });
    for (const c of subs) await walk(childSlug(c), crumbs, c);
  }
  await walk(cfg.resources, []);
}

console.log(`Built into ${out}/`);
