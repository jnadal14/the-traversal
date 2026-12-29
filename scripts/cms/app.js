/**
 * The editor's window. It owns the draft; the preview only reports what was done
 * to it (frame.js), and the server only stores it (server.mjs).
 */
(() => {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const VIEW_NAMES = { desktop: 'Desktop', wide: 'Large screen', tablet: 'iPad', phone: 'Phone' };
    const COLUMNS = { desktop: 3, wide: 4, tablet: 2, phone: 1 };
    const DEVICES = {
        desktop: [['Laptop', 1440, 900], ['Small laptop', 1280, 800], ['iPad sideways', 1180, 820]],
        wide: [['Large monitor', 1920, 1080], ['Extra large', 2560, 1440]],
        tablet: [['iPad', 820, 1180], ['iPad mini', 744, 1133], ['Phone sideways', 852, 393]],
        phone: [['iPhone', 393, 852], ['iPhone Pro Max', 440, 956], ['Android', 412, 915], ['Small Android', 360, 780]],
    };
    const clone = (o) => JSON.parse(JSON.stringify(o));
    const slugOf = (path) => path.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
    const el = (tag, props = {}, ...kids) => {
        const node = Object.assign(document.createElement(tag), props);
        node.append(...kids.filter(k => k != null));
        return node;
    };

    let S;                       // the draft
    let dirty = false;
    let page = 'mosaic', view = 'desktop';
    const device = { desktop: 0, wide: 0, tablet: 0, phone: 0 };
    let selected = null;         // a photograph's path, or a slide's id
    let frame = null;            // frame.js's api, once the preview has loaded
    let scale = 1;
    let undo = [], redo = [];
    const fresh = new Set();     // added this session, outlined in the tray

    // ---------------------------------------------------------------- server
    async function call(method, path, data) {
        let res;
        try {
            res = await fetch(`/api/${path}`, {
                method, body: data instanceof Blob ? data : data === undefined ? undefined : JSON.stringify(data),
            });
        } catch (_) { throw new Error('The editor has stopped. Double-click open.command to start it again; your draft is kept.'); }
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || `The editor answered ${res.status}.`);
        return out;
    }
    let draftTimer = 0, sending = Promise.resolve();
    function queueDraft() {
        clearTimeout(draftTimer);
        draftTimer = setTimeout(() => flush().catch(report), 350);
    }
    function flush() {
        if (!draftTimer) return sending;
        clearTimeout(draftTimer);
        draftTimer = 0;
        const body = clone(S);
        sending = sending.catch(() => {}).then(() => call('PUT', 'draft', body));
        return sending;
    }
    window.addEventListener('pagehide', () => {
        if (draftTimer) fetch('/api/draft', { method: 'PUT', body: JSON.stringify(S), keepalive: true });
    });

    // ---------------------------------------------------------------- draft
    const shapes = () => Object.entries(S.items).map(([src, i]) => ({ src, width: i.w, height: i.h }));
    const columns = (v = view) => window.galleryColumns(v, S.layouts, shapes());
    const slides = (v = view) => S.landing[v] || S.landing.desktop;
    const layouts = () => (page === 'mosaic' ? S.layouts : S.landing);
    const shown = (v = view) => (page === 'mosaic' ? columns(v).flat() : slides(v).map(s => s.id));

    function remember() {
        undo.push(clone(S));
        if (undo.length > 200) undo.shift();
        redo = [];
    }
    function change(edit) {
        remember();
        edit();
        touched();
    }
    function touched() {
        dirty = true;
        queueDraft();
        render();
    }
    function travel(from, to) {
        if (!from.length) return;
        to.push(clone(S));
        const back = from.pop();
        // Files added and crops built since then still exist; only the
        // arrangement and the words go back in time.
        for (const [p, i] of Object.entries(S.items)) back.items[p] = back.items[p] || i;
        for (const [id, s] of Object.entries(S.slides)) {
            if (!back.slides[id]) back.slides[id] = s;
            else if (s.crops) back.slides[id].crops = { ...back.slides[id].crops, ...s.crops };
        }
        const before = JSON.stringify(slides());
        const was = page === 'mosaic' && columns();
        S = back;
        textFor = null;
        if (selected && !shown().includes(selected)) selected = null;
        touched();
        if (page === 'landing' && JSON.stringify(slides()) !== before) reload();
        else if (frame) shown().forEach(k => frame.text(k, page === 'mosaic' ? S.items[k] : S.slides[k]));
        // Bring the piece that changed into view: undoing something off screen
        // looks like nothing happened.
        const piece = was && movedPiece(was, columns());
        if (piece && shown().includes(piece)) {
            selected = piece;
            renderPanel();
            if (frame) frame.select(piece, true);
        }
    }

    /** The one piece that, set aside, makes two arrangements the same. */
    function movedPiece(a, b) {
        if (JSON.stringify(a) === JSON.stringify(b) || a.length !== b.length) return null;
        const without = (cols, p) => JSON.stringify(cols.map(c => c.filter(q => q !== p)));
        return [...new Set([...a.flat(), ...b.flat()])].find(p => without(a, p) === without(b, p));
    }

    /** The first change to a view that follows Desktop gives it its own copy. */
    function setLayout(next) {
        if (view !== 'desktop' && !layouts()[view]) toast(`${VIEW_NAMES[view]} now has its own arrangement.`);
        layouts()[view] = next;
    }

    function shortestColumn(cols) {
        const heights = cols.map(c => c.reduce((h, p) => h + S.items[p].h / S.items[p].w + 0.017, 0));
        return cols[heights.indexOf(Math.min(...heights))];
    }
    function add(ids) {
        change(() => {
            if (page === 'mosaic') {
                const cols = clone(columns());
                ids.forEach(p => shortestColumn(cols).push(p));
                setLayout(cols);
            } else {
                const list = clone(slides());
                const at = list.findIndex(s => s.id === selected);
                const desk = (id) => S.landing.desktop.find(s => s.id === id);
                const entries = ids.map(id => clone(desk(id) || { id }));
                ids.forEach(ensureSlide);
                list.splice(at < 0 || ids.length > 1 ? list.length : at + 1, 0, ...entries);
                setLayout(list);
            }
            selected = ids[ids.length - 1];
        });
        ids.forEach(id => fresh.delete(id));
        if (page === 'landing') reload();
        else if (frame) frame.select(selected, true);
    }
    function ensureSlide(id) {
        if (S.slides[id]) return;
        S.slides[id] = id.startsWith('assets/')
            ? { type: 'image', src: id, title: '', sub: '' }
            : { type: 'video', clip: id, title: '', sub: '', crops: {} };
    }
    function remove(id) {
        if (shown().length < 2) return toast(page === 'mosaic' ? 'The mosaic needs at least one photograph.' : 'The landing page needs at least one slide.');
        const list = shown();
        const next = list[list.indexOf(id) + 1] || list[list.indexOf(id) - 1];
        change(() => {
            setLayout(page === 'mosaic' ? columns().map(c => c.filter(p => p !== id)) : slides().filter(s => s.id !== id));
            selected = page === 'landing' ? next : null;
        });
        toast('Removed, not deleted: it waits on the left. Undo puts it back.');
        if (page === 'landing') reload();
    }

    // ---------------------------------------------------------------- preview
    window.cmsHost = {
        ready(api) {
            frame = api;
            api.setEditing(!$('live').checked);
            if (api.page !== page) return;
            if (page === 'mosaic') {
                api.arrange(columns());
                Object.entries(S.items).forEach(([p, i]) => api.text(p, i));
                if (keepScroll) api.scroll(keepScroll);
                api.select(selected);
            } else if (selected) api.show(selected, true);
        },
        thumb,
        scale: () => scale,
        shape: (id) => { const i = itemOf(id); return [i.w, i.h]; },
        focus(id, focus, done) { if (done) setFocus(id, focus); else moveCrop(focus); },
        select(path) { selected = path; textFor = null; renderPanel(); },
        slide(id) { selected = id; textFor = null; renderStrip(); renderPanel(); },
        arrange(cols, path) { change(() => { setLayout(cols); selected = path; }); fresh.delete(path); renderTray(); },
        remove,
        shortcut,
        fileDrag,
    };
    let keepScroll = 0;
    async function reload() {
        // With no page up yet, one reload has overtaken another: keep its place.
        if (page !== 'mosaic') keepScroll = 0;
        else if (frame && frame.page === 'mosaic') keepScroll = frame.scroll();
        frame = null;
        fit();
        try { await flush(); } catch (err) { report(err); }
        $('frame').src = `/site/${page === 'mosaic' ? 'mosaic' : 'index'}.html?t=${Date.now()}`;
    }
    function fit() {
        const [, w, h] = DEVICES[view][device[view]];
        const box = $('viewport').getBoundingClientRect();
        // Arranging the mosaic, height is only room to work in, so take all there
        // is: the page is the device's width but runs the length of the window.
        // Trying it live, and on the landing page, the real screen matters.
        const fill = page === 'mosaic' && !$('live').checked;
        $('zoomLabel').hidden = !fill;
        const room = [box.width - 32, box.height - (fill ? 14 : 20)];
        scale = fill ? Math.min(room[0] / w, 1) * ($('zoom').checked ? 0.5 : 1) : Math.min(room[0] / w, room[1] / h, 1);
        Object.assign($('frame').style, {
            width: `${w}px`, height: `${fill ? room[1] / scale : h}px`,
            transform: `translate(${(box.width - w * scale) / 2}px, 2px) scale(${scale})`,
        });
    }
    new ResizeObserver(fit).observe($('viewport'));

    function thumb(id) {
        const path = id.startsWith('assets/') ? id : `assets/video/${id}.mp4`;
        return path.endsWith('.mp4') ? `/site/assets/posters/${slugOf(path)}.webp` : `/site/assets/photos/sized/${slugOf(path)}-800.webp`;
    }
    // A photograph with no 800px copy yet still has its full file.
    const picture = (id, props = {}) => el('img', {
        src: thumb(id), alt: '', draggable: false, loading: 'lazy',
        onerror() { this.onerror = null; if (id.startsWith('assets/photos/')) this.src = `/site/${id}`; }, ...props,
    });

    // ---------------------------------------------------------------- render
    function render() {
        document.querySelectorAll('[data-page]').forEach(b => b.setAttribute('aria-pressed', b.dataset.page === page));
        document.querySelectorAll('[data-view]').forEach(b => {
            b.setAttribute('aria-pressed', b.dataset.view === view);
            const own = b.dataset.view !== 'desktop' && Boolean(layouts()[b.dataset.view]);
            b.classList.toggle('own', own);
            b.title = own ? 'Has its own arrangement' : '';
        });
        $('undo').disabled = !undo.length;
        $('redo').disabled = !redo.length;
        $('save').disabled = $('discard').disabled = !dirty;
        const own = view !== 'desktop' && Boolean(layouts()[view]);
        $('follow').textContent = view === 'desktop' ? 'The arrangement other screens follow' : own ? 'Own arrangement' : 'Follows Desktop';
        $('reset').hidden = !own;
        const missing = own ? shown('desktop').filter(p => !shown().includes(p)) : [];
        $('missing').hidden = !missing.length;
        const thing = page === 'mosaic' ? 'piece' : 'slide';
        $('missing').firstElementChild.textContent = `${missing.length} Desktop ${thing}${missing.length === 1 ? ' isn’t' : 's aren’t'} here`;
        $('missing').lastElementChild.onclick = () => add(missing);
        $('device').replaceChildren(...DEVICES[view].map(([name, w, h], i) =>
            el('option', { value: i, textContent: `${name} · ${w} × ${h}`, selected: i === device[view] })));
        $('strip').hidden = page !== 'landing';
        if (frame && frame.page === page && page === 'mosaic') { frame.arrange(columns()); frame.select(selected); }
        renderTray();
        renderStrip();
        renderPanel();
    }

    function renderTray() {
        const here = new Set(shown());
        const id = (p) => (page === 'landing' && p.endsWith('.mp4') ? slugOf(p) : p);
        const desk = new Set(shown('desktop'));
        const spare = Object.keys(S.items).filter(p => !here.has(id(p)))
            .sort((a, b) => fresh.has(b) - fresh.has(a) || (view !== 'desktop' && desk.has(id(b)) - desk.has(id(a))));
        $('trayTitle').textContent = page === 'mosaic' ? 'Not in this mosaic' : 'Not on this landing page';
        $('trayHelp').textContent = !spare.length ? 'Everything is in use. Drop photographs or films anywhere on this window to add more.'
            : page === 'mosaic' ? 'Drag one onto the page.' : 'Press Add to place one after the current slide.';
        // Rebuilt only when it would differ: remaking the pictures makes them blink.
        const now = JSON.stringify([page, view, spare, [...fresh]]);
        if ($('tray').dataset.now === now) return;
        $('tray').dataset.now = now;
        $('tray').classList.toggle('by-button', page === 'landing');
        $('tray').replaceChildren(...spare.map(p => {
            const name = slugOf(p);
            const item = el('div', { className: 'tray-item' + (fresh.has(p) ? ' is-new' : ''), title: name },
                picture(p, { width: S.items[p].w, height: S.items[p].h }),
                p.endsWith('.mp4') ? el('span', { className: 'tag', textContent: 'Film' }) : null,
                el('button', { type: 'button', textContent: 'Add', ariaLabel: `Add ${name}`, onclick: () => add([id(p)]) }));
            if (page === 'mosaic') item.onpointerdown = (e) => trayDrag(e, item, p);
            else item.style.cursor = 'default';
            return item;
        }));
    }
    /** The pointer stays captured out here; the page is told where it is. */
    function trayDrag(e, item, path) {
        if (e.button || e.ctrlKey || e.target.closest('button') || !frame || $('live').checked) return;
        e.preventDefault();
        if (!frame.knows(path)) return toast('One moment, the page is still loading that one.');
        const at = (ev) => {
            const r = $('frame').getBoundingClientRect();
            return [(ev.clientX - r.left) / scale, (ev.clientY - r.top) / scale];
        };
        const start = [e.clientX, e.clientY];
        const api = frame;
        let on = false;
        // Not on the tile: dropping re-renders the tray and would lose it.
        const host = $('tray');
        host.setPointerCapture(e.pointerId);
        const move = (ev) => {
            if (!ev.buttons) return stop(ev);   // the release went unheard
            if (!on && Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) < 6) return;
            if (!on) { on = true; api.begin(path, ...at(ev)); }
            api.move(...at(ev));
        };
        const stop = (ev) => {
            ['pointermove', 'pointerup', 'pointercancel'].forEach(t => host.removeEventListener(t, t === 'pointermove' ? move : stop));
            window.removeEventListener('keydown', escape, true);
            if (!on) return;
            if (ev.type.startsWith('pointer') && ev.type !== 'pointercancel') api.drop(...at(ev)); else api.cancel();
        };
        const escape = (ev) => { if (ev.key === 'Escape') stop(ev); };
        host.addEventListener('pointermove', move);
        host.addEventListener('pointerup', stop);
        host.addEventListener('pointercancel', stop);
        window.addEventListener('keydown', escape, true);
    }

    let stripDrag = false;
    function renderStrip() {
        if (page !== 'landing' || stripDrag) return;
        const strip = $('strip');
        const left = strip.scrollLeft;
        const hadFocus = strip.contains(document.activeElement);
        const words = (id, i) => `${i + 1}. ${S.slides[id].title || 'Untitled'}`;
        if ([...strip.children].map(n => n.dataset.id).join() === slides().map(s => s.id).join()) {
            slides().forEach(({ id }, i) => {
                const node = strip.children[i];
                node.tabIndex = id === selected ? 0 : -1;
                node.setAttribute('aria-selected', id === selected);
                node.lastElementChild.textContent = words(id, i);
            });
        } else strip.replaceChildren(...slides().map(({ id }, i) => {
            const s = S.slides[id];
            const node = el('div', { className: 'slide', tabIndex: id === selected ? 0 : -1, title: 'Drag to reorder' },
                picture(s.type === 'image' ? s.src : s.clip), el('span', { textContent: words(id, i) }));
            node.setAttribute('role', 'option');
            node.setAttribute('aria-selected', id === selected);
            node.dataset.id = id;
            node.onpointerdown = (e) => dragSlide(e, node);
            return node;
        }));
        strip.scrollLeft = left;
        const current = strip.querySelector('[aria-selected="true"]');
        if (current) {
            const a = current.getBoundingClientRect(), b = strip.getBoundingClientRect();
            if (a.left < b.left + 16) strip.scrollLeft += a.left - b.left - 16;
            else if (a.right > b.right - 16) strip.scrollLeft += a.right - b.right + 16;
            if (hadFocus) current.focus({ preventScroll: true });
        }
    }
    function pick(id) {
        selected = id;
        textFor = null;
        renderStrip();
        renderPanel();
        if (frame && frame.page === 'landing') frame.show(id);
    }
    function reorder(ids) {
        const old = slides();
        change(() => setLayout(ids.map(id => clone(old.find(s => s.id === id)))));
        reload();
    }
    function dragSlide(e, node) {
        if (e.button || e.ctrlKey) return;
        const strip = $('strip');
        const x0 = e.clientX;
        let x = x0, rolling = 0;
        const order = () => [...strip.children].map(n => n.dataset.id);
        const before = order();
        strip.setPointerCapture(e.pointerId);
        const move = (ev) => {
            if (!ev.buttons) return stop(ev);   // the release went unheard
            x = ev.clientX;
            if (!stripDrag && Math.abs(x - x0) < 6) return;
            if (!stripDrag) { stripDrag = true; node.classList.add('dragging'); rolling = setInterval(roll, 16); }
            place();
        };
        // Held near an end, the strip keeps moving though the pointer does not.
        const roll = () => {
            const box = strip.getBoundingClientRect();
            const by = x > box.right - 50 && x > x0 ? 8 : x < box.left + 50 && x < x0 ? -8 : 0;
            if (!by) return;
            strip.scrollLeft += by;
            place();
        };
        const place = () => {
            const others = [...strip.children].filter(n => n !== node);
            const next = others.find(n => { const r = n.getBoundingClientRect(); return x < r.left + r.width / 2; }) || null;
            if (node.nextElementSibling !== next) strip.insertBefore(node, next);
        };
        const stop = (ev) => {
            strip.removeEventListener('pointermove', move);
            strip.removeEventListener('pointerup', stop);
            strip.removeEventListener('pointercancel', stop);
            window.removeEventListener('keydown', escape, true);
            clearInterval(rolling);
            const moved = stripDrag, now = order();
            stripDrag = false;
            node.classList.remove('dragging');
            if (moved && /^pointer(up|move)$/.test(ev.type) && now.join() !== before.join()) { selected = node.dataset.id; reorder(now); }
            else if (moved) renderStrip();
            else if (ev.type !== 'keydown') pick(node.dataset.id);
            const current = strip.querySelector('[aria-selected="true"]');
            if (current) current.focus({ preventScroll: true });
        };
        const escape = (ev) => { if (ev.key === 'Escape') stop(ev); };
        window.addEventListener('keydown', escape, true);
        strip.addEventListener('pointermove', move);
        strip.addEventListener('pointerup', stop);
        strip.addEventListener('pointercancel', stop);
    }
    $('strip').addEventListener('keydown', (e) => {
        const ids = slides().map(s => s.id), i = ids.indexOf(selected);
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (i >= 0) remove(selected); return; }
        const to = i + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0);
        if (to === i || !ids[to]) return;
        e.preventDefault();
        if (!e.shiftKey) return pick(ids[to]);
        ids.splice(to, 0, ...ids.splice(i, 1));
        reorder(ids);
    });

    /** One undo step per visit to a field, not one per letter. */
    let textFor = null;
    function field(label, object, key, { rows = 0, hint } = {}) {
        const input = el(rows ? 'textarea' : 'input', { value: object()[key], maxLength: 500 });
        if (rows) input.rows = rows;
        const id = selected;
        input.oninput = () => {
            const mark = `${id} ${key}`;
            if (textFor !== mark) { remember(); textFor = mark; }
            object()[key] = input.value.replace(/\s*\n\s*/g, ' ');
            dirty = true;
            queueDraft();
            if (frame) frame.text(id, object());
            $('undo').disabled = $('save').disabled = $('discard').disabled = false;
            $('redo').disabled = true;
            renderStrip();
        };
        input.onblur = () => { textFor = null; };
        return el('label', { className: 'field' }, el('span', { textContent: label }), input, hint ? el('small', { textContent: hint }) : null);
    }

    function renderPanel() {
        const panel = $('panel');
        // Never rebuild a field that is being typed in.
        if (textFor && panel.contains(document.activeElement)) return;
        const id = selected;
        if (!id || !shown().includes(id)) {
            panel.replaceChildren(el('p', { className: 'help', textContent: page === 'mosaic'
                ? 'Click a photograph to edit its words. Drag it to move it, or use the arrow keys once it is selected.'
                : 'Choose a slide below to edit it. Drag slides to reorder them, or hold Shift and press an arrow key. Drag the picture itself to choose what shows when the screen crops it.' }));
            return;
        }
        if (page === 'mosaic') {
            const item = () => S.items[id];
            const film = item().type === 'video';
            const flag = item().check && el('div', { className: 'flag' },
                el('div', { textContent: 'The place named in these words was a guess. Correct them if it’s wrong.' }),
                el('button', { type: 'button', textContent: 'It’s right', onclick: () => { change(() => { item().check = false; }); frame && frame.text(id, item()); } }));
            panel.replaceChildren(picture(id, { loading: 'eager', decoding: 'sync' }), el('h2', { textContent: slugOf(id) }), ...(flag ? [flag] : []),
                field('Caption', item, 'caption', { rows: 3, hint: film ? 'Shown on hover. Leave blank for none.' : 'Shown on hover, and under the photograph when opened. Leave blank for none.' }),
                field('Alt text', item, 'alt', { rows: 3, hint: 'Never shown. Read aloud by screen readers and used by image search.' }),
                el('button', { type: 'button', textContent: removeLabel(), onclick: () => remove(id) }));
            return;
        }
        const slide = () => S.slides[id];
        panel.replaceChildren(field('Title', slide, 'title'), field('Subtitle', slide, 'sub', { hint: 'The words are shared by every screen.' }),
            cropField(id),
            el('button', { type: 'button', textContent: removeLabel(), onclick: () => remove(id) }));
    }
    // ---------------------------------------------------------------- crop
    const itemOf = (id) => S.items[id.startsWith('assets/') ? id : `assets/video/${id}.mp4`];
    const focusOf = (id) => (slides().find(s => s.id === id) || {}).focus || 'center';
    const readFocus = (focus) => {
        const at = /^(\d+)% (\d+)%$/.exec(focus);
        return at ? [Number(at[1]), Number(at[2])] : [focus !== 'left' ? 50 : DEVICES[view][device[view]][1] > 768 ? 0 : 18, 50]; // as in index.html
    };
    /** How much of the picture this screen shows, across and down, 0 to 1. */
    function visible(id) {
        const { w, h } = itemOf(id);
        const [, W, H] = DEVICES[view][device[view]];
        // Wider pages run the picture 8% past the top and bottom (index.html).
        const s = Math.max(W / w, H * (W > 768 ? 1.16 : 1) / h);
        return [Math.min(1, W / (w * s)), Math.min(1, H / (h * s))];
    }
    let moveCrop = () => {};
    function setFocus(id, focus) {
        let [x, y] = readFocus(focus);
        // Each position across needs its own phone version of a film, so step.
        if (!id.startsWith('assets/')) x = Math.round(x / 5) * 5;
        change(() => {
            const list = clone(slides());
            const entry = list.find(s => s.id === id);
            if (x === 50 && y === 50) delete entry.focus; else entry.focus = `${x}% ${y}%`;
            setLayout(list);
        });
        if (frame && frame.focus) frame.focus(id, focusOf(id));
    }
    /** The whole picture, with a frame over the part this screen keeps. */
    function cropField(id) {
        const size = visible(id);
        const loose = size.map(v => v < 0.995);
        const frameEl = el('div', { className: 'crop-frame', tabIndex: 0 });
        frameEl.setAttribute('role', 'group');
        frameEl.setAttribute('aria-label', 'Part of the picture shown. Move with the arrow keys.');
        const box = el('div', { className: 'crop' }, picture(id, { loading: 'eager' }), frameEl);
        let at = readFocus(focusOf(id));
        const draw = () => Object.assign(frameEl.style, {
            width: `${size[0] * 100}%`, height: `${size[1] * 100}%`,
            left: `${at[0] * (1 - size[0])}%`, top: `${at[1] * (1 - size[1])}%`,
        });
        const text = () => `${at[0]}% ${at[1]}%`;
        moveCrop = (focus) => { if (id === selected) { at = readFocus(focus); draw(); } };
        draw();
        box.onpointerdown = (e) => {
            if (e.button || e.ctrlKey) return;
            e.preventDefault();
            frameEl.focus({ preventScroll: true });
            const r = box.getBoundingClientRect(), start = at, from = [e.clientX, e.clientY];
            const was = focusOf(id);
            // Pressing outside the frame brings it there first.
            const centre = [0, 1].map(k => {
                const p = (from[k] - (k ? r.top : r.left)) / (k ? r.height : r.width);
                const left = at[k] / 100 * (1 - size[k]);
                return p >= left && p <= left + size[k] ? null : p - size[k] / 2;
            });
            const shift = (ev) => {
                if (!ev.buttons) return stop(ev);   // the release went unheard
                const next = [ev.clientX, ev.clientY].map((c, k) => {
                    if (!loose[k]) return start[k];
                    const base = centre[k] === null ? start[k] / 100 * (1 - size[k]) : centre[k];
                    return Math.round(Math.max(0, Math.min(1, (base + (c - from[k]) / (k ? r.height : r.width)) / (1 - size[k]))) * 100);
                });
                if (next.join() === at.join()) return;
                at = next;
                draw();
                if (frame && frame.focus) frame.focus(id, text());
            };
            box.setPointerCapture(e.pointerId);
            shift(e);
            const stop = (ev) => {
                box.onpointermove = box.onpointerup = box.onpointercancel = null;
                if (ev.type !== 'pointercancel' && at.join() !== start.join()) setFocus(id, text());
                else if (ev.type === 'pointercancel') { at = start; draw(); if (frame && frame.focus) frame.focus(id, was); }
            };
            box.onpointermove = shift;
            box.onpointerup = box.onpointercancel = stop;
        };
        frameEl.onkeydown = (e) => {
            const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key];
            if (!step) return;
            e.preventDefault();
            const next = at.map((p, k) => (loose[k] ? Math.max(0, Math.min(100, p + step[k])) : p));
            if (next.join() === at.join()) return;
            at = next;
            setFocus(id, text());
            const again = document.querySelector('.crop-frame');
            if (again) again.focus({ preventScroll: true });
        };
        const slide = S.slides[id];
        const film = itemOf(id);
        const key = focusOf(id);
        const x = readFocus(key)[0];
        const crops = slide.crops || {};
        const uncut = slide.type === 'video' && !crops.full && !crops[key === 'left' ? 'left' : x === 50 ? 'center' : `x${x}`];
        const hint = !loose[0] && !loose[1] ? `All of this ${slide.type === 'video' ? 'film' : 'picture'} fits this screen.`
            : `Drag the frame, or the picture in the preview, ${loose[0] && loose[1] ? 'any way you like' : loose[1] ? 'up or down' : 'left or right'}.`;
        return el('div', { className: 'field' }, el('span', { textContent: `Shown on ${VIEW_NAMES[view]}` }), box,
            el('small', { textContent: hint + (uncut ? ` Saving will ${film.h > film.w ? 'make' : 'cut'} a phone version of this film, which can take a minute.` : '') }),
            el('button', { type: 'button', textContent: 'Centre', disabled: readFocus(key).join() === '50,50', onclick: () => setFocus(id, '50% 50%') }));
    }
    const removeLabel = () => {
        if (view !== 'desktop') return `Remove from ${VIEW_NAMES[view]}`;
        return ['wide', 'tablet', 'phone'].some(v => !layouts()[v]) ? 'Remove from Desktop and screens that follow it' : 'Remove from Desktop';
    };

    // ---------------------------------------------------------------- files
    let hideDrop = 0;
    function fileDrag(type, data) {
        clearTimeout(hideDrop);
        if (type === 'drop') { $('drop').hidden = true; return addFiles([...data.files]); }
        data.dropEffect = 'copy';
        $('drop').hidden = false;
        // dragleave fires between every element and across the frame's edge;
        // dragover repeats while the files are really here, so time out instead.
        hideDrop = setTimeout(() => { $('drop').hidden = true; }, 400);
    }
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(t => window.addEventListener(t, (e) => {
        if (![...e.dataTransfer.types].includes('Files')) return;
        e.preventDefault();
        fileDrag(t, e.dataTransfer);
    }));
    async function addFiles(files) {
        let added = 0;
        const failed = [];
        for (const [i, file] of files.entries()) {
            toast(`Adding ${file.name}${files.length > 1 ? ` (${i + 1} of ${files.length})` : ''}…`, true);
            try {
                const { path, item } = await call('POST', `media?name=${encodeURIComponent(file.name)}`, file);
                S.items[path] = S.items[path] || item;
                fresh.add(path);
                added++;
            } catch (err) { failed.push(err.message); }
        }
        if (added) {
            queueDraft();
            renderTray();
            if (page === 'mosaic') await reload();
            toast(`Added ${added} to the unused work on the left.`);
        }
        if (failed.length) { toast(''); report(new Error(failed.join('\n'))); }
    }
    $('addFiles').onclick = () => $('files').click();
    $('files').onchange = () => { const f = [...$('files').files]; $('files').value = ''; addFiles(f); };

    // ---------------------------------------------------------------- messages
    let toastTimer = 0;
    function toast(text, stay) {
        clearTimeout(toastTimer);
        $('toast').textContent = text;
        $('toast').classList.toggle('on', Boolean(text));
        if (!stay) toastTimer = setTimeout(() => $('toast').classList.remove('on'), 3200);
    }
    function ask(title, content, buttons) {
        return new Promise(done => {
            const d = $('dialog');
            d.returnValue = '';
            $('dialogForm').replaceChildren(el('h2', { textContent: title }), ...content,
                el('div', { className: 'row' }, ...buttons.map(([label, value]) =>
                    el('button', { value, textContent: label, className: value === 'ok' ? 'solid' : '' }))));
            d.onclose = () => done(d.returnValue);
            d.showModal();
        });
    }
    const report = (err) => { toast(''); return ask('That didn’t work', [el('p', { textContent: err.message })], [['Close', 'close']]); };

    // ---------------------------------------------------------------- save, publish
    let busy = false;
    async function working(label, job) {
        if (busy) return;
        busy = true;
        document.querySelector('main').inert = true;
        document.querySelector('.bar').inert = true;
        toast(label, true);
        try { await job(); }
        catch (err) { report(err); }
        finally {
            busy = false;
            document.querySelector('main').inert = false;
            document.querySelector('.bar').inert = false;
        }
    }
    function take(out) {
        if (out.version !== 2) throw new Error('The editor has been updated. Close its Terminal window, then double-click open.command again. Your draft is kept.');
        S = out.state;
        dirty = out.dirty;
        $('conflict').hidden = !out.conflict;
        $('conflictText').textContent = out.conflict || '';
        // Uploads made before this still count as unused work here.
        if (selected && !shown().includes(selected)) selected = null;
        if (page === 'landing' && !selected) selected = slides()[0].id;
        render();
    }
    const save = () => dirty && working('Saving…', async () => {
        await flush();
        take(await call('POST', 'save', S));
        toast('Saved on this Mac. Publish to put it live.');
        if (page === 'landing') reload();   // pick up any newly cut film
    });
    const publish = () => working('Checking with GitHub…', async () => {
        if (dirty) { toast(''); return void await ask('Save first', [el('p', { textContent: 'Publishing puts the saved version live. Save your changes, then publish.' })], [['Close', 'close']]); }
        const plan = await call('GET', 'publish');
        toast('');
        if (!plan.files.length && !plan.waiting.length) return void await ask('Nothing to publish', [el('p', { textContent: 'The live site already has everything saved here.' })], [['Close', 'close']]);
        const kind = (m) => (m === '??' || m.includes('A') ? 'new' : 'changed');
        const message = el('input', { value: 'Update gallery', maxLength: 120 });
        const list = (items) => el('ul', {}, ...items.map(t => el('li', { textContent: t })));
        const content = [];
        if (plan.files.length) content.push(el('p', { textContent: 'These files will go live:' }), list(plan.files.map(f => `${f.file} (${kind(f.mark)})`)),
            el('label', { className: 'field' }, el('span', { textContent: 'Note for the history' }), message));
        if (plan.waiting.length) content.push(el('p', { textContent: 'Earlier commits on this Mac that will go live too:' }), list(plan.waiting));
        if (plan.others.length) content.push(el('p', { textContent: `${plan.others.length} other changed file${plan.others.length > 1 ? 's' : ''} in this folder will be left alone.` }));
        // The page is inert while working, but a modal dialog is not part of it.
        if (await ask('Publish to thetraversal.ca?', content, [['Cancel', 'cancel'], ['Publish', 'ok']]) !== 'ok') return;
        toast('Publishing…', true);
        await call('POST', 'publish', { message: message.value, files: plan.files.map(f => f.file) });
        toast('Published. It takes a minute or two to appear.');
    });
    async function discard() {
        if (await ask('Discard this draft?', [el('p', { textContent: 'Everything goes back to the last save. This can’t be undone.' })], [['Cancel', 'cancel'], ['Discard', 'ok']]) !== 'ok') return;
        await working('Discarding…', async () => {
            await flush().catch(() => {});
            take(await call('POST', 'discard'));
            undo = []; redo = [];
            toast('');
            render();
            reload();
        });
    }
    function shortcut(key, shift) {
        if (busy || $('dialog').open) return;
        // Mid-drag, undo means never mind.
        if (frame && frame.dragging && frame.dragging()) return frame.cancel();
        if (key === 's') save();
        else if (shift) travel(redo, undo);
        else travel(undo, redo);
    }

    // ---------------------------------------------------------------- wiring
    window.addEventListener('keydown', (e) => {
        const k = e.key.toLowerCase();
        if (!(e.metaKey || e.ctrlKey)) {
            // The selected photograph answers its keys wherever the last click was.
            if (page === 'mosaic' && frame && frame.key && !$('live').checked && !busy && !$('dialog').open
                && !e.target.closest('input, textarea, select, .tabs') && frame.key(e.key)) e.preventDefault();
            return;
        }
        if (k !== 'z' && k !== 's') return;
        e.preventDefault();
        shortcut(k, e.shiftKey);
    });
    $('undo').onclick = () => travel(undo, redo);
    $('redo').onclick = () => travel(redo, undo);
    $('save').onclick = save;
    $('publish').onclick = publish;
    $('discard').onclick = $('dropDraft').onclick = discard;
    $('keepDraft').onclick = () => working('', async () => take(await call('POST', 'keep-draft')));
    $('reset').onclick = () => {
        change(() => { layouts()[view] = null; });
        if (selected && !shown().includes(selected)) selected = null;
        render();
        toast(`${VIEW_NAMES[view]} follows Desktop again. Undo brings its own arrangement back.`);
        if (page === 'landing') reload();
    };
    $('live').onchange = () => { fit(); if (frame) frame.setEditing(!$('live').checked); if (!$('live').checked) reload(); };
    $('zoom').onchange = fit;
    $('device').onchange = () => { device[view] = Number($('device').value); if (page === 'landing') reload(); else fit(); };
    document.querySelectorAll('[data-page]').forEach(b => { b.onclick = () => go(b.dataset.page, view); });
    document.querySelectorAll('[data-view]').forEach(b => { b.onclick = () => go(page, b.dataset.view); });
    function go(p, v) {
        if (p === page && v === view) return;
        const samePage = p === page;
        page = p;
        view = v;
        textFor = null;
        if (!samePage || !shown().includes(selected)) selected = page === 'landing' ? slides()[0].id : null;
        // Loaded afresh: the page chooses its view from the width as it opens.
        frame = null;
        keepScroll = 0;
        render();
        reload();
    }

    call('GET', 'state').then(out => { take(out); reload(); }).catch(report);
})();
