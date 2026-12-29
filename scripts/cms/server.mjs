#!/usr/bin/env node
/**
 * The site editor. Runs on this Mac only:
 *
 *   node scripts/cms/server.mjs [--no-open] [--port 4310]
 *
 * (or double-click open.command, which does the same).
 *
 * It serves two things: the editor at /, and the real site at /site/, drawn from
 * the unsaved draft, with frame.js added so it can be dragged about. The files
 * on disk are only touched by Save, and GitHub only by Publish.
 */
import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore, cropOf, focusKey, slugOf, posterOf } from './store.mjs';
import { webName } from '../names.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// Overridable so the editor can be tried against a copy of the site.
const ROOT = resolve(process.env.CMS_ROOT || join(HERE, '..', '..'));
const flag = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i < 0 ? fallback : process.argv[i + 1];
};
const PORT = Number(flag('--port', 4310));
const store = createStore(ROOT);

// Finder starts programs with a bare PATH; Homebrew's tools are not on it.
const ENV = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}` };

const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.mp4': 'video/mp4', '.svg': 'image/svg+xml',
};
const MAX_UPLOAD = 4 * 1024 ** 3;

class Refusal extends Error {}

function run(cmd, args, { timeout = 600000, env = ENV } = {}) {
    return new Promise((ok, fail) => {
        execFile(cmd, args, { cwd: ROOT, env, timeout, maxBuffer: 16 * 1024 ** 2 }, (err, stdout, stderr) => {
            if (!err) return ok(stdout);
            fail(new Refusal((err.killed ? `${cmd} took too long. ` : '') + (stderr.trim() || stdout.trim() || err.message)));
        });
    });
}

// ---------------------------------------------------------------- draft

let state, base, dirty, conflict;

function load() {
    const now = store.signature();
    const draft = store.loadDraft();
    state = store.loadSite();
    base = now;
    dirty = false;
    conflict = null;
    if (!draft) return;
    // Someone edited the site by hand while a draft was open. Keep the draft and
    // say so; Save will refuse until it is resolved one way or the other.
    if (draft.base !== now) conflict = 'The site was changed outside the editor since this draft was started.';
    state = draft.state;
    base = draft.base;
    dirty = true;
}
function keepDraft(next) {
    state = store.validate(next);
    dirty = true;
    store.saveDraft({ base, state });
}

// One long job at a time: two encodes at once, or a save during an upload,
// would trip over the same files.
let queue = Promise.resolve();
const serially = (job) => (queue = queue.then(job, job));

// ---------------------------------------------------------------- media

/** Loaded when first needed, so the editor still opens without them. */
const codecs = () => import('../codec.mjs').catch((err) => {
    if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    throw new Refusal('Adding work needs the image tools. In Terminal, run:  npm install --prefix scripts');
});

/** Size, and the mean colour a tile is painted with until its picture loads. */
async function measure(files) {
    const { sharp } = await codecs();
    return Promise.all(files.map(async (file) => {
        const picture = sharp(join(ROOT, file));
        const { width, height } = await picture.metadata();
        const px = await picture.resize(64, 64, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer();
        const mean = [0, 1, 2].map(c => Math.round(px.reduce((sum, v, i) => (i % 3 === c ? sum + v : sum), 0) / 4096));
        return [width, height, '#' + mean.map(v => v.toString(16).padStart(2, '0')).join('')];
    }));
}

/** Everything in assets/ that no view uses yet, so the tray can offer it. */
async function findUnlisted() {
    const list = (dir, ext) => readdirSync(join(ROOT, dir)).filter(f => f.toLowerCase().endsWith(ext) && !f.startsWith('.')).map(f => `${dir}/${f}`);
    const photos = list('assets/photos', '.webp').filter(p => !state.items[p]);
    const films = list('assets/video', '.mp4').filter(p => !state.items[p] && store.has(posterOf(p)));
    if (!photos.length && !films.length) return;
    try {
        const sizes = await measure([...photos, ...films.map(posterOf)]);
        [...photos, ...films].forEach((p, i) => { state.items[p] = newItem(p, sizes[i]); });
    } catch (err) { console.warn(`Unused work not listed: ${err.message}`); }
}
const newItem = (path, [w, h, tint]) => ({
    type: path.endsWith('.mp4') ? 'video' : 'image', w, h, tint, alt: '', caption: '', check: false,
});

/** A name nothing uses. The scripts skip names that exist, so a clash would
 *  silently show the old photograph in place of the new one. */
function freeName(stem) {
    const masters = ['photos', 'video'].flatMap(d => {
        const dir = join(ROOT, '_masters', d);
        return existsSync(dir) ? readdirSync(dir).map(webName) : [];
    });
    const taken = (s) => masters.includes(s) || ['assets/photos/%.webp', 'assets/photos/archive/%.jpg', 'assets/video/%.mp4', 'assets/posters/%.webp', 'assets/video/mobile/%.mp4']
        .some(p => store.has(p.replace('%', s)));
    if (!taken(stem)) return stem;
    // A letter, not a digit: "-2" would read as part of a film-stock number.
    for (let i = 0; ; i++) {
        const s = `${stem}-${i < 26 ? String.fromCharCode(98 + i) : 'x' + i}`;
        if (!taken(s)) return s;
    }
}

async function addMedia(name, req) {
    const ext = extname(name).toLowerCase();
    const photo = ['.jpg', '.jpeg', '.png', '.tif', '.tiff'].includes(ext);
    if (!photo && !['.mp4', '.mov'].includes(ext)) {
        throw new Refusal(`${name}: use JPEG, PNG or TIFF for photographs, MP4 or MOV for films.`);
    }
    if (photo) await codecs();
    const dir = join(ROOT, '_masters', photo ? 'photos' : 'video');
    mkdirSync(dir, { recursive: true });
    const slug = freeName(webName(name));
    const master = join(dir, slug + ext);
    const partial = join(dir, `.${slug}.upload`);
    try {
        let size = 0;
        await pipeline(req, async function* (chunks) {
            for await (const c of chunks) {
                size += c.length;
                if (size > MAX_UPLOAD) throw new Refusal(`${name} is over 4 GB.`);
                yield c;
            }
        }, createWriteStream(partial));
        if (!size) throw new Refusal(`${name} is empty.`);
        // Opened before it joins the masters: a broken file left there would
        // stop the script for every photograph added after it.
        if (photo) {
            await (await codecs()).sharp(partial).stats()
                .catch(() => { throw new Refusal(`${name} could not be read as a photograph.`); });
        } else {
            await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', partial])
                .then(out => { if (!out.trim()) throw 0; })
                .catch(() => { throw new Refusal(`${name} could not be read as a film.`); });
        }
        renameSync(partial, master);
    } finally { rmSync(partial, { force: true }); }

    const path = photo ? `assets/photos/${slug}.webp` : `assets/video/${slug}.mp4`;
    if (photo) await run('node', ['scripts/optimize-photos.mjs', slug]);
    else await run('bash', ['scripts/encode-video.sh']);
    if (!store.has(path)) throw new Refusal(`${name} was copied to _masters, but its web copy did not appear.`);
    const [size] = await measure([photo ? path : posterOf(path)]);
    // Remembered here too, in case the window closes before it hears back.
    state.items[path] = newItem(path, size);
    return { path, item: state.items[path] };
}

/** Phones need a portrait cut of any clip on the landing page. */
async function buildCrops(s) {
    // The iPad view counts too: below 768px it uses the portrait encodes.
    for (const view of ['phone', 'tablet']) {
        for (const entry of s.landing[view] || s.landing.desktop) {
            const slide = s.slides[entry.id];
            if (slide.type !== 'video') continue;
            const known = cropOf(slide, entry.focus);
            if (known && store.has(`assets/video/mobile/${known}.mp4`)) continue;
            const film = s.items[`assets/video/${slide.clip}.mp4`];
            const key = film && film.h > film.w ? 'full' : focusKey(entry.focus);
            const anchor = { left: 0.18, center: 0.5, full: 0.5 }[key] ?? Number(key.slice(1)) / 100;
            const name = `${slide.clip}-${key}`;
            await run('bash', ['scripts/encode-video.sh', '--crop', slide.clip, String(anchor), name]);
            slide.crops = { ...slide.crops, [key]: name };
        }
    }
}

// ---------------------------------------------------------------- publish

// Never stop to ask a question nobody can see.
const GIT_ENV = { ...ENV, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: `${process.env.GIT_SSH_COMMAND || 'ssh'} -o BatchMode=yes -o ConnectTimeout=15` };
const git = (...args) => run('git', args, { env: GIT_ENV, timeout: 180000 });

/** Every file the saved site needs that this editor may have written. */
function ownFiles(s) {
    const files = new Set(['gallery-manifest.js', 'index.html', 'mosaic.html', 'sitemap.xml']);
    const film = (slug) => { files.add(`assets/video/${slug}.mp4`); files.add(`assets/posters/${slug}.webp`); };
    const photo = (p) => { files.add(p); [800, 1200].forEach(w => files.add(`assets/photos/sized/${slugOf(p)}-${w}.webp`)); };
    store.usedPaths(s).forEach(p => (s.items[p].type === 'image' ? photo(p) : film(slugOf(p))));
    store.usedSlides(s).forEach(id => {
        const e = s.slides[id];
        if (e.type === 'image') return photo(e.src);
        film(e.clip);
        Object.values(e.crops || {}).forEach(n => { files.add(`assets/video/mobile/${n}.mp4`); files.add(`assets/posters/${n}-m.webp`); });
    });
    return [...files];
}

async function publishPlan() {
    if (dirty) throw new Refusal('Save first, then publish.');
    const branch = (await git('rev-parse', '--abbrev-ref', 'HEAD')).trim();
    if (branch !== 'main') throw new Refusal(`The site publishes from main, but this folder is on "${branch}".`);
    await git('fetch', '--quiet', 'origin', 'main');
    const [behind, ahead] = (await git('rev-list', '--left-right', '--count', 'origin/main...HEAD')).trim().split(/\s+/).map(Number);
    if (behind) throw new Refusal(`GitHub has ${behind} change${behind > 1 ? 's' : ''} this Mac does not. Run "git pull" in Terminal first.`);
    const own = ownFiles(state);
    const missing = own.filter(f => !store.has(f));
    if (missing.length) throw new Refusal(`These files are missing, so the live site would break:\n${missing.join('\n')}`);
    const parse = (out) => out.split('\0').filter(Boolean).map(l => ({ mark: l.slice(0, 2).trim(), file: l.slice(3) }));
    const files = parse(await git('status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...own));
    const all = parse(await git('status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'));
    const mine = new Set(files.map(f => f.file));
    const waiting = ahead ? (await git('log', '--format=%s', 'origin/main..HEAD')).trim().split('\n') : [];
    return { files, waiting, others: all.filter(f => !mine.has(f.file)).map(f => f.file) };
}

async function publish(message, expected) {
    const plan = await publishPlan();
    const names = plan.files.map(f => f.file);
    if (JSON.stringify(names) !== JSON.stringify(expected)) throw new Refusal('The files changed since that summary. Have another look before publishing.');
    if (!names.length && !plan.waiting.length) throw new Refusal('Everything is already live.');
    if (names.length) {
        await git('add', '--', ...names);
        // Naming the files keeps anything else already staged out of this commit.
        await git('commit', '--quiet', '-m', message, '--', ...names);
    }
    try { await git('push', '--quiet', 'origin', 'main'); }
    catch (err) { throw new Refusal(`Committed on this Mac, but GitHub did not accept it. Publish again to retry.\n\n${err.message}`); }
}

// ---------------------------------------------------------------- http

async function body(req, limit = 4 * 1024 ** 2) {
    const parts = [];
    let size = 0;
    for await (const c of req) {
        if ((size += c.length) > limit) throw new Refusal('That is too large.');
        parts.push(c);
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
}
const view = () => ({ version: 2, state, dirty, conflict });

const api = {
    'GET state': () => view(),
    'PUT draft': async (req) => { const next = await body(req); await serially(() => keepDraft(next)); return { dirty }; },
    'POST discard': () => serially(async () => { store.discardDraft(); load(); await findUnlisted(); return view(); }),
    'POST keep-draft': () => serially(() => { base = store.signature(); conflict = null; store.saveDraft({ base, state }); return view(); }),
    'POST save': (req) => serially(async () => {
        const next = store.validate(await body(req));
        await buildCrops(next);
        // Keep the finished crops even if the save itself is then refused.
        keepDraft(next);
        const changed = store.save(state, base);
        load();
        await findUnlisted();
        return { ...view(), changed };
    }),
    'POST media': (req, url) => serially(() => addMedia(String(url.searchParams.get('name') || ''), req)),
    'GET publish': () => serially(publishPlan),
    'POST publish': (req) => serially(async () => {
        const { message, files } = await body(req);
        await publish(String(message || '').trim() || 'Update gallery', files);
        return {};
    }),
};

function sendFile(req, res, file) {
    const { size } = statSync(file);
    const headers = { 'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
    // Safari will not play a film, nor Chrome seek one, without byte ranges.
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let start = 0, end = size - 1, status = 200;
    if (m && (m[1] || m[2])) {
        start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
        end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
        status = 206;
        headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = size ? end - start + 1 : 0;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || !size) return res.end();
    const stream = createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
}
function sendText(res, text, type) {
    res.writeHead(200, { 'Content-Type': TYPES[type], 'Cache-Control': 'no-store' });
    res.end(text);
}

function serveSite(req, res, path) {
    const file = path || 'index.html';
    const inject = (html) => html.replace(/<\/body>/i, '<script src="/frame.js"></script>\n</body>');
    if (file === 'gallery-manifest.js') return sendText(res, store.renderManifest(state), '.js');
    if (file === 'index.html') return sendText(res, inject(store.renderIndex(state)), '.html');
    if (file === 'mosaic.html') return sendText(res, inject(store.read('mosaic.html')), '.html');
    const full = resolve(ROOT, file);
    const inside = full.startsWith(ROOT + sep) && !file.split('/').some(p => p.startsWith('.') || p === '_masters');
    if (!inside || !existsSync(full) || !statSync(full).isFile()) { res.writeHead(404); return res.end(); }
    sendFile(req, res, full);
}

const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const EDITOR = { '/': 'app.html', '/app.js': 'app.js', '/app.css': 'app.css', '/frame.js': 'frame.js' };

const server = createServer(async (req, res) => {
    try {
        // This can commit and push, so nothing but the editor's own page may use
        // it: not another website in the same browser, nor a DNS name aimed here.
        const origin = req.headers.origin;
        const write = req.method !== 'GET' && req.method !== 'HEAD';
        if (!HOSTS.has(req.headers.host) || (origin && !HOSTS.has(origin.replace(/^http:\/\//, ''))) || (write && !origin)) {
            res.writeHead(403); return res.end();
        }
        const url = new URL(req.url, `http://${req.headers.host}`);
        const path = decodeURIComponent(url.pathname);
        if (path.startsWith('/api/')) {
            const handler = api[`${req.method} ${path.slice(5)}`];
            if (!handler) { res.writeHead(404); return res.end(); }
            const out = await handler(req, url);
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            return res.end(JSON.stringify(out));
        }
        if (EDITOR[path]) return sendText(res, readFileSync(join(HERE, EDITOR[path]), 'utf8'), extname(EDITOR[path]));
        if (path.startsWith('/site/')) return serveSite(req, res, path.slice(6));
        res.writeHead(404); res.end();
    } catch (err) {
        if (!(err instanceof Refusal)) console.error(err);
        if (res.headersSent) return res.destroy();
        req.resume();   // let a refused upload finish, or the browser never sees why
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message || String(err) }));
    }
});
// A 4K film can take longer to arrive than Node's default five minutes.
server.requestTimeout = 0;

const address = `http://localhost:${PORT}/`;
const open = () => { if (!process.argv.includes('--no-open')) spawn('open', [address], { stdio: 'ignore' }).on('error', () => {}); };
server.on('error', (err) => {
    if (err.code !== 'EADDRINUSE') throw err;
    // Double-clicked twice: the editor is already running, so just show it.
    console.log(`Already running at ${address}`);
    open();
});
load();
await findUnlisted();
server.listen(PORT, '127.0.0.1', () => {
    console.log(`\n  Site editor: ${address}\n  Leave this window open while you work. Close it to stop the editor.\n`);
    open();
});
