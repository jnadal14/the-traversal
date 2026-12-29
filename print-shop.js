/**
 * Print shop — configuration and lightbox integration.
 *
 * This file sits ON TOP of the gallery. It does not modify gallery-manifest.js
 * and mosaic.html does not know it exists beyond loading it, so adding, removing
 * or reordering work in the gallery needs no change here. A photograph gets a
 * Buy Print button the moment it has links in print-links.js, and silently has
 * none until then — so a half-finished shop never shows a broken button.
 *
 * The two-file split matters:
 *
 *   print-shop.js    (this file)  — what you edit: sizes, prices, exclusions.
 *   print-links.js   (generated)  — Stripe Payment Link URLs. Never edit by hand;
 *                                   `node scripts/sync-print-links.mjs` writes it.
 *
 * Adding new work later:
 *   1. Drop the photograph in as usual and add it to gallery-manifest.js.
 *   2. node scripts/sync-print-links.mjs
 *   3. Commit. The button appears on its own.
 *
 * Changing a price means new Stripe Prices and new links; the sync script handles
 * that too, and leaves the old ones inactive rather than deleting purchase history.
 */

window.PRINT_SHOP_CONFIG = (() => {

    // ---------------------------------------------------------------- EDIT ME

    // Flip to false to hide every Buy Print button without removing the code.
    const enabled = false;

    // Two tiers, offered on every photograph. `id` is the stable key written
    // into print-links.js — renaming one orphans its links, so add a new tier
    // rather than rename. `amount` is in cents, matching Stripe.
    //
    // `shortEdge` is the only dimension fixed here. The long edge is worked out
    // from each photograph's own aspect ratio, so a 3:2 frame is offered at
    // 8 × 12 and a 4:5 frame at 8 × 10 — both "Small", both $50, and neither
    // one cropped. Fixing both edges instead would have forced 38 of the 50
    // photographs into a 4:5 box, cutting about a sixth off the long edge of
    // every 3:2 frame and nearly a third off the two 16:9 ones.
    const tiers = [
        { id: 'small', label: 'Small', shortEdge: 8,  amount: 5000 },
        { id: 'large', label: 'Large', shortEdge: 16, amount: 9000 },
    ];

    const currency = 'cad';

    // Photographs that must never be sold — client work, commissioned frames,
    // anything you do not hold print rights to. Paths as they appear in
    // gallery-manifest.js, without the ?v= suffix.
    //
    // Empty: every photograph in the gallery is for sale. Add a line here and
    // re-run the sync to withdraw one — the button disappears on its own, and
    // the existing Stripe links stay in place until you deactivate them in the
    // Dashboard, so an in-flight order is never broken by an edit here.
    //
    //   'assets/photos/some-commission.jpg',
    const exclude = [];

    // Shown under the size buttons. Keep it short; the lightbox is for the photo.
    const note = 'Archival pigment print on matte cotton rag. Ships from Vancouver.';

    // The "click any photograph for prints" note that grows out of the bottom of
    // the nav. It first appears once someone has scrolled a little and paused,
    // then keeps coming back for as long as they stay on the page.
    const hint = {
        enabled: true,
        firstAfterScrollPx: 380,   // how far down the gallery before it can first appear
        firstDelayMs: 1800,        // then how long before it does
        visibleMs: 3500,           // how long it stays open each time
        repeatEveryMs: 4500,       // pause between appearances
    };

    // Read only by scripts/sync-print-links.mjs, at the moment a Payment Link is
    // created — the browser never uses any of it. Kept here so there is exactly
    // one file to edit. Changing shipping or tax means re-running the sync, which
    // issues fresh links.
    const fulfillment = {
        // Where you are willing to post a print. ISO country codes.
        shipTo: ['CA', 'US'],

        // Flat rates offered at checkout. `amount` in cents, same currency as
        // the prints. Delivery estimate is what Stripe shows beside the price.
        shippingRates: [
            { id: 'ca-standard', label: 'Canada — standard', amount: 1800, minDays: 5, maxDays: 10, countries: ['CA'] },
            { id: 'us-standard', label: 'United States — standard', amount: 2800, minDays: 7, maxDays: 14, countries: ['US'] },
        ],

        // Stripe Tax works out GST/PST from the buyer's address. It requires tax
        // registrations to be configured in the Stripe Dashboard first; until
        // they are, leave this false or checkout will error.
        automaticTax: false,

        // Physical goods: Stripe uses this to work out tax on prints.
        // General tangible goods. See stripe.com/docs/tax/tax-codes
        taxCode: 'txcd_99999999',

        // Where Stripe sends the buyer after paying. Must be a real page on the
        // site; leave null to use Stripe's own hosted confirmation.
        afterPaymentUrl: null,
    };

    // -------------------------------------------------------------- END EDIT

    // Derived, not configured. The short edge comes from the tier; the long edge
    // follows the photograph's real proportions, rounded to the nearest half
    // inch — a rounding of at most a quarter inch, under half a percent of the
    // edge, which is inside the trim margin of any print anyway.
    // Orientation is preserved: a portrait frame yields a portrait print.
    function printSize(width, height, tier) {
        const long = Math.max(width, height);
        const short = Math.min(width, height);
        const otherEdge = Math.round((tier.shortEdge * long / short) * 2) / 2;
        const portrait = height > width;
        const w = portrait ? tier.shortEdge : otherEdge;
        const h = portrait ? otherEdge : tier.shortEdge;
        const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
        return { w, h, label: `${fmt(w)} × ${fmt(h)}″` };
    }

    return { enabled, tiers, currency, exclude, note, fulfillment, hint, printSize };
})();


(() => {
    'use strict';

    const cfg = window.PRINT_SHOP_CONFIG;
    if (!cfg || !cfg.enabled) return;

    const lightbox = document.getElementById('lightbox');
    const lightboxImg = document.getElementById('lightboxImg');
    if (!lightbox || !lightboxImg) return;   // not the gallery page

    // Links are generated, and may legitimately not exist yet.
    const LINKS = window.PRINT_LINKS || {};

    // Print dimensions follow each photograph's proportions, and the gallery
    // manifest already records them — so read from there rather than duplicating
    // a second table that could drift out of step with the first.
    const DIMENSIONS = (() => {
        const out = {};
        (window.GALLERY_MANIFEST || []).forEach(item => {
            if (item.type !== 'image') return;
            out[keyFor(item.src)] = { w: item.width, h: item.height };
        });
        return out;
    })();

    // gallery-manifest.js appends ?v=ASSET_VERSION, and the browser resolves src
    // to an absolute URL. The stable identity of a photograph is its repo-relative
    // path, so reduce whatever we are given back to that.
    function keyFor(src) {
        if (!src) return '';
        let path;
        try { path = new URL(src, location.href).pathname; }
        catch (_) { path = String(src); }
        path = path.split('?')[0];
        // A tile shows a responsive copy (assets/photos/sized/name-800.webp);
        // its links are keyed by the full photograph.
        path = path.replace(/assets\/photos\/sized\/(.+)-\d+\.webp$/i, 'assets/photos/$1.webp');
        // The photographs were .jpg when the first links were made, and Stripe
        // knows them by that name. scripts/sync-print-links.mjs does the same.
        path = path.replace(/^(.*assets\/photos\/.+)\.webp$/i, '$1.jpg');
        const i = path.indexOf('assets/');
        return i === -1 ? path.replace(/^\//, '') : path.slice(i);
    }

    // The gallery holds each tile's source in data-src and only assigns img.src
    // as the tile nears the viewport (mosaic.html builds tiles that way). A
    // visitor who scrolls briskly and clicks a tile that has not loaded yet
    // hands openLightbox() an empty src, which resolves to the page URL — so the
    // photograph could not be identified and its Buy buttons never appeared.
    // Remember what was actually clicked, straight off the tile, including
    // data-src.
    let clickedKey = null;
    const noteTile = (target) => {
        const img = target && target.closest
            ? target.closest('#gallery-grid .gallery-item img')
            : null;
        if (!img) return;
        clickedKey = keyFor(img.dataset.full || img.currentSrc || img.src || img.dataset.src || '');
        // Promote it now rather than leaving the lightbox to open on an empty
        // frame. This is exactly what the gallery's own loader does a moment
        // later; doing it on click just stops the picture arriving late.
        if (!img.getAttribute('src') && img.dataset.src) {
            if (typeof window.__promoteTile === 'function') window.__promoteTile(img);
            else { img.src = img.dataset.src; delete img.dataset.src; }
        }
    };
    document.addEventListener('click', (e) => noteTile(e.target), true);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') noteTile(e.target);
    }, true);

    const money = new Intl.NumberFormat('en-CA', {
        style: 'currency',
        currency: cfg.currency.toUpperCase(),
        maximumFractionDigits: 0,
    });

    // ---------- UI ----------
    const panel = document.createElement('div');
    panel.className = 'print-shop';
    panel.hidden = true;
    // The lightbox closes on any click that reaches it (mosaic.html wires
    // onclick="closeLightbox()" on the overlay itself), so the whole panel has to
    // stop its clicks from bubbling or buying a print would dismiss the photo.
    panel.addEventListener('click', (e) => e.stopPropagation());

    const heading = document.createElement('span');
    heading.className = 'print-shop-heading';
    heading.textContent = 'Buy a print';

    const row = document.createElement('div');
    row.className = 'print-shop-sizes';

    const noteEl = document.createElement('span');
    noteEl.className = 'print-shop-note';
    noteEl.textContent = cfg.note || '';

    panel.append(heading, row, noteEl);
    lightbox.appendChild(panel);

    // Buttons are rebuilt per photograph so each one carries its own link.
    let buyButtons = [];

    function render(key) {
        const links = LINKS[key];
        row.textContent = '';
        buyButtons = [];

        const available = links
            ? cfg.tiers.filter(t => typeof links[t.id] === 'string' && links[t.id])
            : [];

        if (!available.length) {
            panel.hidden = true;      // no links yet: show nothing at all
            return;
        }

        const dims = DIMENSIONS[key];

        available.forEach(tier => {
            const a = document.createElement('a');
            a.className = 'print-shop-size';
            a.href = links[tier.id];
            // Checkout opens in its own tab so the gallery is still there when
            // they come back, whether or not they complete the purchase.
            a.target = '_blank';
            a.rel = 'noopener';
            a.innerHTML =
                '<span class="print-shop-size-label"></span>' +
                '<span class="print-shop-size-price"></span>';
            // Show the real inches this photograph prints at. If the manifest
            // somehow has no dimensions for it, fall back to the tier name so
            // the button still works rather than showing a broken size.
            const size = dims ? cfg.printSize(dims.w, dims.h, tier) : null;
            a.querySelector('.print-shop-size-label').textContent = size ? size.label : tier.label;
            a.querySelector('.print-shop-size-price').textContent = money.format(tier.amount / 100);
            a.setAttribute('aria-label',
                `Buy the ${tier.label.toLowerCase()} print` +
                (size ? `, ${size.label}` : '') +
                `, ${money.format(tier.amount / 100)}`);
            row.appendChild(a);
            buyButtons.push(a);
        });

        panel.hidden = false;
    }

    // ---------- Lightbox binding ----------
    // Deliberately observed rather than hooked into openLightbox(): this file
    // then depends on nothing in mosaic.html but two element ids, and cannot be
    // broken by that script being refactored.
    //
    // Driven off the CURRENT state every time, never off a remembered previous
    // state. MutationObserver coalesces: closing the lightbox and opening it on
    // another photograph within one microtask delivers a single callback, and a
    // handler that compared active-now against active-last would see no change
    // and skip the render — leaving the panel blank on a photograph that is for
    // sale. Clicking briskly from one picture to the next did exactly that.
    let renderedKey = null;
    const sync = () => {
        if (!lightbox.classList.contains('active')) {
            panel.hidden = true;
            renderedKey = null;      // so reopening the same photo re-renders
            return;
        }
        // Trust the lightbox when it is actually showing a photograph; fall back
        // to whatever tile was clicked when it is not (an unloaded tile leaves
        // the lightbox src empty, which resolves to the page's own URL).
        const fromLightbox = keyFor(lightboxImg.currentSrc || lightboxImg.src);
        const key = /^assets\/photos\//.test(fromLightbox) ? fromLightbox : (clickedKey || fromLightbox);
        if (key === renderedKey) return;   // already showing the right thing
        renderedKey = key;
        render(key);
    };

    // One handler for both signals: the lightbox opening or closing, and the
    // photograph changing underneath it while it stays open.
    const observer = new MutationObserver(sync);
    observer.observe(lightbox, { attributes: true, attributeFilter: ['class'] });
    observer.observe(lightboxImg, { attributes: true, attributeFilter: ['src'] });

    sync();

    // ---------- Nav note ----------
    // Nothing on the gallery says the photographs are for sale; you only find out
    // by opening one. The bottom nav grows a second line under its links, lifting
    // them up, holds it a few seconds, then settles back down, and does it again
    // every so often for as long as someone stays on the page.
    //
    // There is deliberately no "already seen" memory. An earlier version kept one
    // in sessionStorage, which survives a hard refresh, so after one showing the
    // note never came back in that tab.
    (function navNote() {
        const S = cfg.hint || {};
        if (S.enabled === false) return;
        if (!Object.keys(LINKS).length) return;      // no shop yet, nothing to say

        const nav = document.querySelector('.bottom-nav');
        const scroller = document.getElementById('overview');
        if (!nav || !scroller) return;

        // Read on every use, so an edit to the settings applies to the next cycle.
        const setting = (key, fallback) => (Number.isFinite(S[key]) ? S[key] : fallback);

        const note = document.createElement('span');
        note.className = 'print-hint';
        note.setAttribute('role', 'status');
        note.setAttribute('aria-live', 'polite');
        const label = document.createElement('span');
        label.className = 'print-hint-text';
        note.appendChild(label);
        // Absolutely positioned inside the nav: it never joins the row of links and
        // never changes the pill's width. Only the pill's height moves.
        nav.appendChild(note);
        nav.classList.add('has-print-hint');

        function wordings() {
            const verb = window.matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click';
            return [
                verb + ' any photograph for prints',
                verb + ' any photo for prints',
                verb + ' a photo for prints',
                verb + ' for prints',
                'Prints',
            ];
        }

        // The note sits under the links, so it has to fit within the pill's own
        // width, not the screen's. Take the longest wording that genuinely fits.
        function chooseWording() {
            const cs = getComputedStyle(nav);
            const room = nav.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
            if (!(room > 0)) return false;          // not laid out yet
            const options = wordings();
            for (let i = 0; i < options.length; i++) {
                label.textContent = options[i];
                if (label.getBoundingClientRect().width <= room) return true;
            }
            return false;
        }

        // Never while they're looking at a photograph or an About/Contact sheet,
        // and never into a background tab.
        function goodMoment() {
            return !document.hidden
                && !lightbox.classList.contains('active')
                && !document.querySelector('.sheet.open');
        }

        let isOpen = false;
        let timer = 0;

        function schedule(delay) {
            clearTimeout(timer);
            timer = setTimeout(openNote, delay);
        }

        function openNote() {
            if (isOpen) return;
            // Not a good moment: skip this round rather than queue it up.
            if (!goodMoment() || !chooseWording()) {
                schedule(setting('repeatEveryMs', 4500));
                return;
            }
            // Resting bottom padding, read while closed (no inline style yet).
            const restPad = parseFloat(getComputedStyle(nav).paddingBottom) || 0;
            const lineHeight = label.getBoundingClientRect().height;
            const spacing = 5;
            note.style.bottom = restPad + 'px';
            // The nav is anchored by its bottom edge, so extra bottom padding makes
            // the pill taller upward: the links rise and the note fills the space.
            nav.style.paddingBottom = (restPad + spacing + lineHeight) + 'px';
            nav.classList.add('print-hint-open');
            isOpen = true;
            timer = setTimeout(closeNote, setting('visibleMs', 3500));
        }

        function closeNote() {
            if (!isOpen) return;
            isOpen = false;
            nav.classList.remove('print-hint-open');
            nav.style.paddingBottom = '';            // back to the stylesheet value
            schedule(setting('repeatEveryMs', 4500));
        }

        // The loop starts once they have scrolled past the first row or so.
        scroller.addEventListener('scroll', function firstScroll() {
            if (scroller.scrollTop < setting('firstAfterScrollPx', 380)) return;
            scroller.removeEventListener('scroll', firstScroll);
            schedule(setting('firstDelayMs', 1800));
        }, { passive: true });

        // Tapping it puts it away for this round; it still comes back later.
        note.addEventListener('click', closeNote);

        // Get out of the way when a photograph or a sheet opens, or the tab is left.
        const putAwayIfBusy = () => { if (isOpen && !goodMoment()) closeNote(); };
        const watch = new MutationObserver(putAwayIfBusy);
        watch.observe(lightbox, { attributes: true, attributeFilter: ['class'] });
        document.querySelectorAll('.sheet').forEach(el =>
            watch.observe(el, { attributes: true, attributeFilter: ['class'] }));
        document.addEventListener('visibilitychange', putAwayIfBusy);
    })();

    // ---------- Keyboard ----------
    // mosaic.html traps Tab onto its close button while the lightbox is open,
    // which would make these buttons unreachable by keyboard. Handle Tab first,
    // in the capture phase, and cycle through close + the buy buttons instead.
    // Done here so mosaic.html needs no edit.
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return;
        if (!lightbox.classList.contains('active')) return;
        if (panel.hidden || !buyButtons.length) return;   // let the original trap stand

        const closeBtn = lightbox.querySelector('.lightbox-close');
        const ring = [closeBtn, ...buyButtons].filter(Boolean);
        const at = ring.indexOf(document.activeElement);
        const next = e.shiftKey
            ? (at <= 0 ? ring.length - 1 : at - 1)
            : (at === -1 || at === ring.length - 1 ? 0 : at + 1);

        e.preventDefault();
        e.stopImmediatePropagation();   // keep mosaic.html's trap from re-grabbing
        ring[next].focus();
    }, true);
})();
