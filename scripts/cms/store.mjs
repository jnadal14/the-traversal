/**
 * Reads and writes the files the editor owns.
 *
 *   gallery-manifest.js  the mosaic: every piece in use, and each view's columns
 *   index.html           the landing slides and the opening-poster preloads
 *   mosaic.html          the manifest's ?v= and the landing clip it warms
 *   sitemap.xml          the image entries
 *   _masters/cms/        git-ignored: the draft, and the text of unused work
 *
 * Only the parts between CMS markers (plus the ?v= and the sitemap's images) are
 * ever rewritten, so everything else in those files stays hand-editable.
 */
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import vm from 'node:vm';

export const VIEWS = ['desktop', 'wide', 'tablet', 'phone'];
export const COLUMNS = { desktop: 3, wide: 4, tablet: 2, phone: 1 };
/** 'X% Y%', or one of the two words older slides use. */
const FOCUS = /^(left|center|(\d|[1-9]\d|100)% (\d|[1-9]\d|100)%)$/;
const CROP_KEY = /^(left|center|full|x\d{1,3})$/;
/** Which portrait encode a focus needs; the same rule as index.html. */
export function focusKey(focus = 'center') {
    const x = parseInt(focus, 10);
    return Number.isNaN(x) ? focus : x === 50 ? 'center' : `x${x}`;
}
export const cropOf = (slide, focus) => slide.crops && (slide.crops.full || slide.crops[focusKey(focus)]);
export const SITE_FILES = ['gallery-manifest.js', 'index.html', 'mosaic.html', 'sitemap.xml'];

const PHOTO = /^assets\/photos\/[A-Za-z0-9][A-Za-z0-9._-]*\.webp$/;
const FILM = /^assets\/video\/[A-Za-z0-9][A-Za-z0-9._-]*\.mp4$/;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

// Safe inside a single-quoted JS string and inside an inline <script>: a typed
// "</script>" must not be able to end the block it is written into.
const js = (s) => "'" + String(s ?? '')
    .replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    .replace(/[\r\n\u2028\u2029]+/g, ' ')
    .replace(/<(?=[/!])/g, '\\x3c') + "'";

export const slugOf = (path) => path.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
export const posterOf = (path) => `assets/posters/${slugOf(path)}.webp`;
export const hash = (text) => createHash('sha1').update(text).digest('hex');

function between(text, name, file) {
    const start = `CMS:${name}:START`, end = `CMS:${name}:END`;
    const a = text.indexOf(start), b = text.indexOf(end);
    if (a < 0 || b < a || text.indexOf(start, a + 1) >= 0) {
        throw new Error(`${file} is missing its ${start} / ${end} markers.`);
    }
    // The body is every whole line between the two marker lines.
    return [text.indexOf('\n', a) + 1, text.lastIndexOf('\n', b) + 1];
}
const readBlock = (text, name, file) => text.slice(...between(text, name, file));
function writeBlock(text, name, body, file) {
    const [a, b] = between(text, name, file);
    return text.slice(0, a) + body + text.slice(b);
}

export function createStore(root) {
    const dir = join(root, '_masters', 'cms');
    const LIBRARY = join(dir, 'library.json');
    const DRAFT = join(dir, 'draft.json');
    const read = (f) => readFileSync(join(root, f), 'utf8');
    const has = (f) => existsSync(join(root, f));
    const json = (f, fallback) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : fallback);

    /** Temp file then rename, so a crash can never leave half a page. */
    function writeAll(files) {
        const staged = [];
        try {
            for (const [path, text] of files) {
                writeFileSync(path + '.cms-tmp', text);
                staged.push(path);
            }
        } catch (err) {
            staged.forEach(p => rmSync(p + '.cms-tmp', { force: true }));
            throw err;
        }
        staged.forEach(p => renameSync(p + '.cms-tmp', p));
    }

    /**
     * Drafts from before the photographs became WebP: follow the new names, and
     * drop the captions that were only ever a copy of the alt text.
     */
    function modernise(old) {
        const next = JSON.parse(JSON.stringify(old).replace(/assets\/photos\/([^"\/]+)\.jpg/g,
            (jpg, name) => (has(`assets/photos/${name}.webp`) ? `assets/photos/${name}.webp` : jpg)));
        for (const i of Object.values(next.items || {})) if (i.caption === i.alt) i.caption = '';
        for (const list of Object.values(next.landing || {})) {
            for (const e of list || []) if (e.focus === 'right') e.focus = '100% 50%';
        }
        return next;
    }
    function readLibrary() {
        const library = json(LIBRARY, { version: 2, items: {}, slides: {} });
        return library.version ? library : modernise(library);
    }

    /** Changes only when the arrangement or words on disk do. Edits to the rest of
     *  the pages (styles, scripts) are no conflict: Save leaves them alone. */
    const signature = () => hash(JSON.stringify(loadSite({ library: false })));

    /** The site as it is on disk, in the editor's shape. */
    function loadSite({ library: withLibrary = true } = {}) {
        const source = read('gallery-manifest.js');
        const box = { window: {} };
        vm.runInNewContext(source, box, { timeout: 1000 });
        const items = {};
        for (const e of box.window.GALLERY_MANIFEST) {
            const path = e.src.split('?')[0];
            items[path] = {
                type: e.type, w: e.width, h: e.height, tint: e.tint || '',
                alt: e.alt || '', caption: e.caption || '', check: false,
            };
        }
        // The flag lives in a comment, which running the file cannot see.
        for (const line of source.split('\n')) {
            const m = line.match(/^\s*(?:image|video)\('(assets\/[^']+)'.*\/\* check \*\/\s*$/);
            if (m && items[m[1]]) items[m[1]].check = true;
        }
        const library = withLibrary ? readLibrary() : {};
        for (const [path, item] of Object.entries(library.items || {})) {
            if (!items[path] && has(path)) items[path] = item;
        }

        const slideBox = {};
        vm.runInNewContext(readBlock(read('index.html'), 'SLIDES', 'index.html')
            + ';this.L = LANDING_LIBRARY; this.V = LANDING_LAYOUTS;', slideBox, { timeout: 1000 });
        const slides = { ...(library.slides || {}), ...slideBox.L };
        // Through JSON so nothing from the sandbox's realm leaks out.
        return JSON.parse(JSON.stringify({
            items, layouts: box.window.GALLERY_LAYOUTS, slides, landing: slideBox.V,
        }));
    }

    /** Throws a readable message rather than ever writing a broken site. */
    function validate(s) {
        const bad = (m) => { throw new Error(m); };
        const text = (v, what) => (typeof v === 'string' && v.length <= 600) || bad(`${what} is too long or not text.`);
        if (!s || !s.items || !s.layouts || !s.slides || !s.landing) bad('The draft is incomplete.');
        for (const [path, i] of Object.entries(s.items)) {
            if (!(i.type === 'image' ? PHOTO : FILM).test(path)) bad(`Unexpected file name: ${path}`);
            if (!(Number.isInteger(i.w) && i.w > 0 && Number.isInteger(i.h) && i.h > 0)) bad(`${path} has no size.`);
            if (i.tint && !/^#[0-9a-f]{6}$/i.test(i.tint)) bad(`${path} has a bad tint.`);
            text(i.alt, `The alt text of ${path}`); text(i.caption, `The caption of ${path}`);
        }
        for (const [id, sl] of Object.entries(s.slides)) {
            if (sl.type === 'video' ? !SLUG.test(sl.clip) || sl.clip !== id : sl.src !== id || !PHOTO.test(id)) bad(`Bad slide: ${id}`);
            text(sl.title, `The title of ${id}`); text(sl.sub, `The subtitle of ${id}`);
            for (const [f, name] of Object.entries(sl.crops || {})) {
                if (!CROP_KEY.test(f) || !SLUG.test(name)) bad(`Bad phone crop on ${id}`);
            }
        }
        for (const view of VIEWS) {
            const cols = s.layouts[view];
            if (cols === null && view !== 'desktop') { /* follows desktop */ }
            else {
                if (!Array.isArray(cols) || cols.length !== COLUMNS[view]) bad(`The ${view} mosaic needs ${COLUMNS[view]} columns.`);
                const flat = cols.flat();
                if (new Set(flat).size !== flat.length) bad(`The ${view} mosaic shows a photo twice.`);
                flat.forEach(p => s.items[p] || bad(`The ${view} mosaic uses unknown work: ${p}`));
                if (!flat.length) bad(`The ${view} mosaic is empty.`);
            }
            const list = s.landing[view];
            if (list === null && view !== 'desktop') continue;
            if (!Array.isArray(list) || !list.length) bad(`The ${view} landing page needs at least one slide.`);
            if (new Set(list.map(e => e.id)).size !== list.length) bad(`The ${view} landing page shows a slide twice.`);
            list.forEach(e => {
                if (!s.slides[e.id]) bad(`The ${view} landing page uses an unknown slide: ${e.id}`);
                if (e.focus && !FOCUS.test(e.focus)) bad(`Bad crop on ${e.id}`);
            });
        }
        return s;
    }

    /** Work placed in at least one view, desktop order first. */
    function usedPaths(s) {
        return [...new Set(VIEWS.flatMap(v => (s.layouts[v] || []).flat()))];
    }
    const usedSlides = (s) => [...new Set(VIEWS.flatMap(v => (s.landing[v] || []).map(e => e.id)))];

    function itemLine(path, i) {
        const fn = i.type === 'image' ? 'image' : 'video';
        const args = [js(path), i.w, i.h, js(i.tint), js(i.alt), js(i.caption)];
        return `        ${fn}(${args.join(', ')}),${i.check ? ' /* check */' : ''}\n`;
    }
    function layoutBlock(layouts) {
        return VIEWS.map(v => layouts[v] === null ? `    ${v}: null,\n`
            : `    ${v}: [\n` + layouts[v].map(col =>
                '        [\n' + col.map(p => `            ${js(p)},\n`).join('') + '        ],\n').join('') + '    ],\n').join('');
    }
    function renderManifest(text, s, { everything = false } = {}) {
        const used = usedPaths(s);
        const paths = everything ? [...new Set([...used, ...Object.keys(s.items)])] : used;
        text = writeBlock(text, 'ITEMS', paths.map(p => itemLine(p, s.items[p])).join(''), 'gallery-manifest.js');
        return writeBlock(text, 'LAYOUTS', layoutBlock(s.layouts), 'gallery-manifest.js');
    }

    function slidesBlock(s) {
        const pad = '        ';
        const lib = usedSlides(s).map(id => {
            const e = s.slides[id];
            const media = e.type === 'video' ? `type: 'video', clip: ${js(e.clip)}` : `type: 'image', src: ${js(e.src)}`;
            const crops = e.type === 'video' && Object.keys(e.crops || {}).length
                ? `, crops: { ${Object.entries(e.crops).map(([f, n]) => `${f}: ${js(n)}`).join(', ')} }` : '';
            return `${pad}    ${js(id)}: { ${media}, title: ${js(e.title)}, sub: ${js(e.sub)}${crops} },\n`;
        }).join('');
        const views = VIEWS.map(v => s.landing[v] === null ? `${pad}    ${v}: null,\n`
            : `${pad}    ${v}: [\n` + s.landing[v].map(e =>
                `${pad}        { id: ${js(e.id)}${e.focus && e.focus !== 'center' ? `, focus: ${js(e.focus)}` : ''} },\n`).join('') + `${pad}    ],\n`).join('');
        return `${pad}const LANDING_LIBRARY = {\n${lib}${pad}};\n${pad}const LANDING_LAYOUTS = {\n${views}${pad}};\n`;
    }

    /**
     * What each width opens on. Two rules meet here: the view (520/1000/1600)
     * picks the slide, and 768 picks the portrait or landscape encode. Equal
     * neighbours are merged, so the usual result is just two ranges.
     */
    function openers(s) {
        const ranges = [
            [0, 520, 'phone'], [521, 768, 'tablet'], [769, 1000, 'tablet'], [1001, 1599, 'desktop'], [1600, Infinity, 'wide'],
        ].map(([min, max, view]) => {
            const first = (s.landing[view] || s.landing.desktop)[0];
            const slide = s.slides[first.id];
            if (slide.type === 'image') return { min, max, src: slide.src, poster: slide.src, video: false };
            const crop = max <= 768 && cropOf(slide, first.focus);
            return crop
                ? { min, max, video: true, src: `assets/video/mobile/${crop}.mp4`, poster: `assets/posters/${crop}-m.webp` }
                : { min, max, video: true, src: `assets/video/${slide.clip}.mp4`, poster: `assets/posters/${slide.clip}.webp` };
        });
        return ranges.reduce((out, r) => {
            const last = out.at(-1);
            if (last && last.src === r.src) last.max = r.max; else out.push(r);
            return out;
        }, []);
    }
    const media = (r) => [r.min > 0 && `(min-width: ${r.min}px)`, r.max < Infinity && `(max-width: ${r.max}px)`].filter(Boolean).join(' and ');

    function renderIndex(text, s) {
        const v = text.match(/const ASSET_V = '(\?v=\d+)'/);
        if (!v) throw new Error('index.html has no ASSET_V.');
        text = writeBlock(text, 'SLIDES', slidesBlock(s), 'index.html');
        // The href must match what the page asks for exactly, or it downloads twice.
        return writeBlock(text, 'PRELOAD', openers(s).map(r => {
            const m = media(r);
            return `    <link rel="preload" href="${r.poster}${r.video ? v[1] : ''}" as="image" fetchpriority="high"${m ? ` media="${m}"` : ''}>\n`;
        }).join(''), 'index.html');
    }
    function renderMosaic(text, s, index, version) {
        const v = index.match(/const ASSET_V = '(\?v=\d+)'/)[1];
        if (version) text = text.replace(/(<script src="gallery-manifest\.js\?v=)\d+/, `$1${version}`);
        return writeBlock(text, 'OPENERS', '                const openers = [\n' + openers(s).map(r =>
            `                    [${js(media(r) || 'all')}, ${js(r.src + (r.video ? v : ''))}],\n`).join('') + '                ];\n', 'mosaic.html');
    }
    function renderSitemap(text, s, today) {
        const images = usedPaths(s).filter(p => s.items[p].type === 'image').map(p =>
            `    <image:image>\n      <image:loc>https://www.thetraversal.ca/${p}</image:loc>\n    </image:image>\n`).join('');
        const out = text.replace(/(<loc>https:\/\/www\.thetraversal\.ca\/mosaic\.html<\/loc>\s*<lastmod>[^<]*<\/lastmod>\n)[\s\S]*?(  <\/url>)/,
            (_, head, tail) => head + images + tail);
        return out === text ? text : out.replace(/(mosaic\.html<\/loc>\s*<lastmod>)[^<]*/, `$1${today}`);
    }

    /** Writes the site. Refuses if its content changed since the draft was started. */
    function save(state, base) {
        validate(state);
        if (base !== signature()) {
            throw new Error('The arrangement or text on disk changed outside the editor since this draft was started. Nothing was saved.');
        }
        const old = Object.fromEntries(SITE_FILES.map(f => [f, read(f)]));
        const d = new Date(), two = (n) => String(n).padStart(2, '0');
        const today = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
        const next = {};
        next['gallery-manifest.js'] = renderManifest(old['gallery-manifest.js'], state);
        next['index.html'] = renderIndex(old['index.html'], state);
        // Down to the second: two saves on one day must both reach visitors.
        const version = next['gallery-manifest.js'] !== old['gallery-manifest.js']
            && today.replace(/-/g, '') + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds());
        next['mosaic.html'] = renderMosaic(old['mosaic.html'], state, next['index.html'], version);
        next['sitemap.xml'] = renderSitemap(old['sitemap.xml'], state, today);

        // Text of work no longer on the site, so bringing it back brings its words.
        const used = new Set(usedPaths(state)), slides = new Set(usedSlides(state));
        const rest = (o, keep) => Object.fromEntries(Object.entries(o).filter(([k]) => !keep.has(k)));
        mkdirSync(dir, { recursive: true });
        const changed = SITE_FILES.filter(f => next[f] !== old[f]);
        writeAll([
            [LIBRARY, JSON.stringify({ version: 2, items: rest(state.items, used), slides: rest(state.slides, slides) }, null, 2) + '\n'],
            ...changed.map(f => [join(root, f), next[f]]),
        ]);
        rmSync(DRAFT, { force: true });
        return changed;
    }

    return {
        loadSite, validate, save, signature, usedPaths, usedSlides, read, has,
        renderManifest: (s) => renderManifest(read('gallery-manifest.js'), s, { everything: true }),
        renderIndex: (s) => renderIndex(read('index.html'), s),
        loadDraft() {
            const draft = json(DRAFT, null);
            if (!draft || draft.version) return draft;
            // Only the names and captions moved under it, so it is no conflict.
            return { version: 2, base: signature(), state: modernise(draft.state) };
        },
        saveDraft(draft) { mkdirSync(dir, { recursive: true }); writeAll([[DRAFT, JSON.stringify({ version: 2, ...draft })]]); },
        discardDraft: () => rmSync(DRAFT, { force: true }),
    };
}
