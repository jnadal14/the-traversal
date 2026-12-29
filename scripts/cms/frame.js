/**
 * Runs inside the previewed page, only when the editor's server adds it. The
 * page underneath is the real one: this moves its own tiles with its own
 * placeTiles(), so what is dragged about is what will be published.
 */
(() => {
    'use strict';
    const host = window.parent !== window && window.parent.cmsHost;
    if (!host) return;

    let editing = true;
    const style = document.createElement('style');
    style.textContent = `
        .cms-edit .gallery-item { cursor: grab; }
        .cms-edit .gallery-item, .cms-edit .gallery-item * { user-select: none; -webkit-user-select: none; }
        .cms-edit .gallery-item img, .cms-edit .gallery-video video { transform: none !important; cursor: inherit; }
        .cms-edit .gallery-item.cms-selected::after {
            content: ''; position: absolute; inset: 0; border: 4px solid #fff; border-radius: 2px;
            box-shadow: inset 0 0 0 3px #1a1a1a; pointer-events: none;
        }
        .cms-edit .gallery-item.cms-selected .tile-caption { opacity: 1; }
        .cms-edit .gallery-item.cms-moving { opacity: 0.3; }
        .cms-edit .gallery-item.cms-check::before {
            content: 'Place not confirmed'; position: absolute; z-index: 1; top: 10px; left: 10px; padding: 2px 9px 4px;
            font: 600 15px 'Darker Grotesque', sans-serif; color: #8a4b08; background: #fdf3e3; border-radius: 4px; pointer-events: none;
        }
        .cms-edit .gallery-column::after {
            content: attr(data-cms-end); display: block; padding: 8px 2px;
            font: 500 16px 'Darker Grotesque', sans-serif; color: #6d6d6d; text-align: center;
        }
        /* It floats over the photographs underneath, and does nothing here. */
        .cms-edit .bottom-nav { display: none; }
        .cms-edit .slide, .cms-edit [data-enter] { cursor: default; }
        .cms-edit .slide.cms-loose { cursor: grab; }
        .cms-edit .slide.cms-loose:active { cursor: grabbing; }
        .cms-ghost {
            position: fixed; z-index: 9999; margin: 0; pointer-events: none; opacity: 0.92; overflow: hidden;
            border-radius: 3px; box-shadow: 0 18px 50px rgba(0, 0, 0, 0.4); background-size: cover; background-position: center;
        }
        .cms-dragging, .cms-dragging * { cursor: grabbing !important; }
        /* No bounce at the ends, no swiping back a page, and no browser nudging
           the scroll to make up for tiles that were moved on purpose. */
        .cms-edit, .cms-edit body, .cms-edit #overview { overscroll-behavior: none; }
        .cms-edit #overview, .cms-edit #overview * { overflow-anchor: none; }
    `;
    document.head.appendChild(style);
    const root = document.documentElement;
    root.classList.add('cms-edit');

    // ---------- Shared ----------
    // Capture phase, on window: ahead of every listener the page has.
    const own = (type, handler) => window.addEventListener(type, handler, { capture: true, passive: false });
    const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
    // The page is drawn scaled down, so a slip of the hand covers more of its
    // pixels the smaller it is shown. Distances a hand makes go through this.
    const hand = (px) => px / host.scale();

    own('keydown', (e) => {
        const k = e.key.toLowerCase();
        if ((e.metaKey || e.ctrlKey) && (k === 'z' || k === 's')) { swallow(e); host.shortcut(k, e.shiftKey); }
    });
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(t => own(t, (e) => {
        if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { swallow(e); host.fileDrag(t, e.dataTransfer); }
    }));
    own('dragstart', (e) => { if (editing) e.preventDefault(); });

    const isMosaic = Boolean(document.getElementById('gallery-grid'));
    const api = isMosaic ? mosaic() : landing();
    api.setEditing = (on) => {
        editing = on;
        root.classList.toggle('cms-edit', on);
        if (!on && api.cancel) api.cancel();
    };
    window.cms = api;
    host.ready(api);

    // ---------- Mosaic ----------
    function mosaic() {
        const overview = document.getElementById('overview');
        const grid = document.getElementById('gallery-grid');
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const pathOf = new Map([...galleryTiles].map(([path, tile]) => [tile, path]));
        let columns = window.galleryColumns(galleryView());
        let selected = null;
        let drag = null;
        let press = null;
        const copy = (cols) => cols.map(c => c.slice());
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

        /** Places tiles, sliding the ones that moved so the eye can follow. */
        function show(next, { slide = true } = {}) {
            const before = new Map();
            if (slide && !still) galleryTiles.forEach(t => { if (t.isConnected) before.set(t, t.getBoundingClientRect()); });
            columns = next;
            placeTiles(columns);
            if (window.__preloadPlacedTiles) window.__preloadPlacedTiles();
            else galleryImages.forEach(img => { if (img.isConnected && img.dataset.src) promoteTile(img); });
            before.forEach((a, t) => {
                if (!t.isConnected || t.classList.contains('cms-moving')) return;
                const b = t.getBoundingClientRect();
                const dx = a.left - b.left, dy = a.top - b.top;
                const seen = (r) => r.bottom > -200 && r.top < innerHeight + 200;
                if ((!dx && !dy) || (!seen(a) && !seen(b))) return;
                t.getAnimations().filter(x => x.id === 'cms').forEach(x => x.cancel());
                t.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 200, easing: 'ease-out', id: 'cms' });
            });
            measureEnds();
        }

        function measureEnds() {
            const ends = [...grid.children].map(c => (c.lastElementChild ? c.lastElementChild.offsetTop + c.lastElementChild.offsetHeight : 0));
            const longest = Math.max(...ends);
            [...grid.children].forEach((c, i) => {
                const short = Math.round(longest - ends[i]);
                c.dataset.cmsEnd = grid.children.length < 2 ? '' : short < 2 ? 'Longest column' : `Ends ${short}px short`;
            });
        }

        /** Where a tile is going to be, though it may still be sliding there. */
        function resting(tile) {
            const { top, bottom } = tile.getBoundingClientRect();
            const css = getComputedStyle(tile).transform;
            const slid = css === 'none' ? 0 : new DOMMatrix(css).m42;
            return { top: top - slid, bottom: bottom - slid };
        }

        function select(path, { scroll = false, tell = true } = {}) {
            galleryTiles.forEach((t, p) => t.classList.toggle('cms-selected', p === path));
            selected = path;
            const tile = path && galleryTiles.get(path);
            if (scroll && tile && tile.isConnected) {
                const r = resting(tile);
                if (r.top < 0 || r.bottom > overview.clientHeight) {
                    overview.scrollBy({ top: (r.top + r.bottom - overview.clientHeight) / 2, behavior: still ? 'auto' : 'smooth' });
                }
            }
            if (tell) host.select(path);
        }

        /**
         * Where a tile dragged to this point belongs. Worked out from the layout
         * as if the tile were not in it, so the answer never depends on where it
         * was a moment ago; measuring the live layout makes tiles flicker between
         * two places as each move shifts the thing being measured.
         */
        function target(x, top, path) {
            const boxes = [...grid.children].map(c => c.getBoundingClientRect());
            let c = boxes.findIndex(b => x < b.right + 4);
            if (c < 0) c = boxes.length - 1;
            const gap = parseFloat(getComputedStyle(galleryTiles.values().next().value).marginBottom) || 0;
            const others = columns[c].filter(p => p !== path);
            let y = boxes[c].top, index = 0, best = Math.abs(top - y);
            others.forEach((p, i) => {
                y += galleryTiles.get(p).offsetHeight + gap;
                if (Math.abs(top - y) < best) { best = Math.abs(top - y); index = i + 1; }
            });
            return [c, index];
        }

        function begin(path, x, y, { fromTray = false } = {}) {
            const tile = galleryTiles.get(path);
            if (!tile) return;
            const from = tile.isConnected && tile.getBoundingClientRect();
            const width = from ? from.width : grid.children[0].clientWidth;
            const height = from ? from.height : width / (ratioOf(tile) || 1.5);
            const ghost = document.createElement('div');
            ghost.className = 'cms-ghost';
            ghost.style.cssText = `width:${width}px;height:${height}px;background-image:url("${host.thumb(path)}")`;
            document.body.appendChild(ghost);
            tile.classList.add('cms-moving');
            root.classList.add('cms-dragging');
            drag = {
                path, tile, ghost, fromTray, x, y, before: copy(columns),
                dx: from ? x - from.left : width / 2, dy: from ? y - from.top : height / 2, frame: 0,
                y0: y, armed: false, speed: 0, owed: 0, at: performance.now(),
            };
            select(path, { tell: !fromTray });
            follow(x, y);
            const tick = () => {
                if (!drag) return;
                const now = performance.now();
                const dt = Math.min(0.05, (now - drag.at) / 1000);
                drag.at = now;
                // Near an edge, scroll; quicker the closer the pointer gets. A
                // tile picked up near an edge must first be carried towards it,
                // or away and back: picking one up is not asking to scroll.
                const height = overview.clientHeight;
                const zone = Math.min(height * 0.14, hand(110));
                const push = Math.max(-1, Math.min(1, (drag.y < zone ? drag.y - zone : Math.max(0, drag.y - height + zone)) / zone));
                if (!push || (drag.y - drag.y0) * push > hand(30) * Math.abs(push)) drag.armed = true;
                const near = drag.fromTray ? inside(drag.x, drag.y) : inside(drag.x, drag.y, hand(200));
                const want = drag.armed && near ? push * Math.abs(push) * height * 1.3 : 0;
                // Gathers speed, but stops or turns at once. By the clock, not
                // the frame, so a 120Hz screen does not run twice as fast.
                if (!want || want * drag.speed < 0) drag.speed = 0;
                drag.speed += (want - drag.speed) * Math.min(1, dt * 6);
                // Safari scrolls whole pixels only, so save up the fractions.
                drag.owed = want ? drag.owed + drag.speed * dt : 0;
                const whole = Math.trunc(drag.owed);
                if (whole) { drag.owed -= whole; overview.scrollTop += whole; }
                drag.frame = requestAnimationFrame(tick);
            };
            drag.frame = requestAnimationFrame(tick);
        }
        const ratioOf = (tile) => { const [w, h] = tile.style.aspectRatio.split('/').map(Number); return w / h; };
        const inside = (x, y, slack = 0) => x >= -slack && y >= -slack && x <= innerWidth + slack && y <= innerHeight + slack;

        function follow(x, y) {
            if (!drag) return;
            drag.x = x; drag.y = y;
            drag.ghost.style.left = `${x - drag.dx}px`;
            drag.ghost.style.top = `${y - drag.dy}px`;
            settle();
        }
        function settle() {
            let next;
            if (drag.fromTray && !inside(drag.x, drag.y)) next = copy(drag.before);
            else {
                const [c, i] = target(drag.x, drag.y - drag.dy, drag.path);
                next = columns.map(col => col.filter(p => p !== drag.path));
                next[c].splice(i, 0, drag.path);
            }
            if (!same(next, columns)) show(next);
        }
        function end(keep) {
            if (!drag) return;
            const d = drag;
            drag = null;
            press = null;
            cancelAnimationFrame(d.frame);
            d.ghost.remove();
            d.tile.classList.remove('cms-moving');
            root.classList.remove('cms-dragging');
            if (!keep) show(d.before);
            else if (!same(columns, d.before)) host.arrange(copy(columns), d.path);
        }

        /** Arrow keys: one place up or down, or across at the same height. */
        function nudge(key) {
            const c = columns.findIndex(col => col.includes(selected));
            if (c < 0) return;
            const i = columns[c].indexOf(selected);
            const next = copy(columns);
            next[c].splice(i, 1);
            if (key === 'ArrowUp' || key === 'ArrowDown') {
                const to = i + (key === 'ArrowUp' ? -1 : 1);
                if (to < 0 || to > next[c].length) return;
                next[c].splice(to, 0, selected);
            } else {
                const to = c + (key === 'ArrowLeft' ? -1 : 1);
                if (!next[to]) return;
                const box = grid.children[to].getBoundingClientRect();
                next[to].splice(target(box.left + box.width / 2, resting(galleryTiles.get(selected)).top, selected)[1], 0, selected);
            }
            show(next);
            select(selected, { scroll: true, tell: false });
            host.arrange(copy(next), selected);
        }

        let scrolled = -1e9;
        overview.addEventListener('scroll', () => {
            scrolled = performance.now();
            if (drag) settle();   // the page moved under the tile being held
        }, { passive: true });

        own('pointerdown', (e) => {
            if (!editing) return;
            e.stopImmediatePropagation();
            // Control-click opens a menu, and its release is never reported.
            if (e.button || e.ctrlKey || !grid.contains(e.target)) return;
            const now = performance.now();
            press = {
                tile: e.target.closest('.gallery-item'), x: e.clientX, y: e.clientY, id: e.pointerId, at: now,
                // Pressing on a page still in motion is how one stops it.
                stopping: now - scrolled < 150,
            };
            // Captured, so the release is heard even outside the frame.
            if (press.tile) try { overview.setPointerCapture(press.id); } catch (_) {}
        });
        own('pointermove', (e) => {
            if (!editing || !press || e.pointerId !== press.id) return;
            e.stopImmediatePropagation();
            // Moving with no button held: the release went unheard. Let go here
            // rather than have the tile, and the scrolling, follow the pointer.
            if (!e.buttons) return lift(true)(e);
            if (drag) return follow(e.clientX, e.clientY);
            if (!press.tile) return;
            // Held on past the stop, it becomes an ordinary press from here.
            if (press.stopping && performance.now() - press.at < 250) { press.x = e.clientX; press.y = e.clientY; return; }
            if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < hand(6)) return;
            begin(pathOf.get(press.tile), press.x, press.y);
            follow(e.clientX, e.clientY);
        });
        const lift = (keep) => (e) => {
            if (!press || e.pointerId !== press.id) return;
            const wasDrag = drag;
            const { tile, stopping } = press;
            press = null;
            // Released past the edge still counts: the page is showing where the
            // tile would land, and Escape is there for changing one's mind.
            if (wasDrag) end(keep);
            else if (keep && !stopping) select(tile ? pathOf.get(tile) : null);
        };
        own('pointerup', lift(true));
        own('pointercancel', lift(false));
        const letGo = () => { press = null; end(false); };
        window.addEventListener('blur', () => { if (press) letGo(); });
        own('contextmenu', () => { if (press) letGo(); });
        own('click', (e) => { if (editing) swallow(e); });
        own('keydown', (e) => {
            if (!editing || e.metaKey || e.ctrlKey) return;
            if (drag) { swallow(e); if (e.key === 'Escape') end(false); return; }
            const tile = e.target.closest && e.target.closest('.gallery-item');
            if ((e.key === 'Enter' || e.key === ' ') && tile) { swallow(e); select(pathOf.get(tile)); }
            else if (key(e.key)) swallow(e);
        });
        /** Keys for the selected tile. The editor passes on those pressed out there. */
        function key(k) {
            if (!selected || drag) return false;
            if (/^Arrow(Up|Down|Left|Right)$/.test(k)) nudge(k);
            else if (k === 'Delete' || k === 'Backspace') host.remove(selected);
            else if (k === 'Escape') select(null);
            else return false;
            return true;
        }

        measureEnds();
        window.addEventListener('resize', measureEnds);
        return {
            page: 'mosaic',
            arrange: (cols) => { end(false); if (!same(cols, columns)) show(copy(cols)); },
            select: (path, scroll) => select(path, { scroll, tell: false }),
            text(path, item) {
                const tile = galleryTiles.get(path);
                if (!tile) return;
                tile.querySelector('.tile-caption').textContent = item.caption;
                const img = tile.querySelector('img');
                if (img) img.alt = item.alt;
                tile.classList.toggle('cms-check', Boolean(item.check && item.caption));
            },
            knows: (path) => galleryTiles.has(path),
            scroll: (y) => (y === undefined ? overview.scrollTop : (overview.scrollTop = y)),
            begin: (path, x, y) => begin(path, x, y, { fromTray: true }),
            move: follow,
            drop: (x, y) => end(inside(x, y)),
            cancel: () => end(false),
            dragging: () => Boolean(drag),
            key,
        };
    }

    // ---------- Landing ----------
    function landing() {
        own('click', (e) => {
            if (!editing) return;
            if (!e.target.closest('.rail-tick')) swallow(e);   // the rail still works
        });
        own('keydown', (e) => { if (editing && e.key === 'Enter') swallow(e); });
        const indexOf = (id) => landingLayout(LANDING_VIEW).findIndex(s => s.id === id);
        const idAt = (i) => landingLayout(LANDING_VIEW)[i].id;

        /** How far the picture overhangs the screen, in px, across and down. */
        function spare(i) {
            const [w, h] = host.shape(idAt(i));
            const W = slidesEl.clientWidth, H = slidesEl.clientHeight;
            const scale = Math.max(W / w, mediaEls[i].offsetHeight / h);
            return [w * scale - W, h * scale - H];
        }
        const read = (focus) => {
            const at = /^(\d+)% (\d+)%$/.exec(focus);
            return at ? [Number(at[1]), Number(at[2])] : [focus !== 'left' ? 50 : isMobileLayout ? 18 : 0, 50];
        };
        function setFocus(id, focus) {
            const i = indexOf(id);
            if (i < 0) return;
            const item = LANDING_SLIDES[i];
            item.focus = focus || 'center';
            placeFocus(mediaEls[i], item);
            // A phone may be showing a film already cut to its old position.
            if (item.type === 'video') swapVideoVariants();
        }
        const loosen = () => slideEls.forEach((s, i) => s.classList.toggle('cms-loose', spare(i).some(px => px > 2)));
        loosen();
        window.addEventListener('resize', loosen);

        // Drag the picture itself to choose what the crop keeps.
        let pan = null;
        own('pointerdown', (e) => {
            if (!editing || e.button || e.ctrlKey || !e.target.closest('.slide') || isAnimating()) return;
            const item = LANDING_SLIDES[activeIndex];
            pan = { id: idAt(activeIndex), x: e.clientX, y: e.clientY, from: read(item.focus), was: item.focus, room: spare(activeIndex), focus: null, pointer: e.pointerId };
            slidesEl.setPointerCapture(e.pointerId);
            swallow(e);
        });
        own('pointermove', (e) => {
            if (!pan || e.pointerId !== pan.pointer) return;
            swallow(e);
            if (!e.buttons) return drop(true)(e);   // the release went unheard
            const moved = [e.clientX - pan.x, e.clientY - pan.y];
            if (!pan.focus && Math.hypot(...moved) < hand(4)) return;
            const at = pan.from.map((p, k) => (pan.room[k] > 2 ? Math.round(Math.max(0, Math.min(100, p - moved[k] / pan.room[k] * 100))) : p));
            const focus = `${at[0]}% ${at[1]}%`;
            if (focus === pan.focus) return;
            pan.focus = focus;
            setFocus(pan.id, focus);
            host.focus(pan.id, focus, false);
        });
        const drop = (keep) => (e) => {
            if (!pan || (e.pointerId !== undefined && e.pointerId !== pan.pointer)) return;
            const { id, was, focus } = pan;
            pan = null;
            if (!focus) return;
            if (!keep) { setFocus(id, was); host.focus(id, was, false); } else host.focus(id, focus, true);
        };
        own('pointerup', drop(true));
        own('pointercancel', drop(false));
        own('wheel', (e) => { if (pan) swallow(e); });   // or the slide leaves mid-drag
        own('keydown', (e) => { if (pan && e.key === 'Escape') { swallow(e); drop(false)(e); } });

        let told = activeIndex;
        new MutationObserver(() => {
            if (activeIndex === told) return;
            told = activeIndex;
            host.slide(idAt(told));
        }).observe(document.getElementById('slides'), { subtree: true, attributes: true, attributeFilter: ['class'] });
        return {
            page: 'landing',
            show(id, jump) {
                const i = indexOf(id);
                if (i < 0 || i === activeIndex) return;
                told = i;
                if (!jump) return goToIndex(i);
                stopTween();
                primeReady = true;
                pos = target = i;
                setActive(i);
                rerender();
                settle();
            },
            focus: setFocus,
            text(id, slide) {
                const i = indexOf(id);
                if (i < 0) return;
                const wrap = slideEls[i].querySelector('.slide-title-wrap');
                wrap.querySelector('.slide-title').textContent = slide.title;
                let sub = wrap.querySelector('.slide-sub');
                if (!sub) { sub = document.createElement('span'); sub.className = 'slide-sub'; wrap.appendChild(sub); }
                sub.textContent = slide.sub;
                sub.hidden = !slide.sub;
            },
        };
    }
})();
