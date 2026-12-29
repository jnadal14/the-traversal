#!/usr/bin/env node
/**
 * Create the Stripe Payment Links the print shop needs, and write print-links.js.
 *
 * The site is static and has no backend, so nothing may ever hold a Stripe secret
 * key at runtime. This script is the whole server side: it runs on your machine,
 * occasionally, and its only output is a file of public https://buy.stripe.com
 * URLs that are safe to commit and safe to publish.
 *
 * It is idempotent by design. Every object it creates is tagged with metadata
 * naming the photograph and size, and every run looks for that tag before making
 * anything. Run it as often as you like; add ten photographs and it creates ten
 * photographs' worth of links and leaves the rest alone.
 *
 *   export STRIPE_SECRET_KEY=rk_test_...        # restricted key, see below
 *   node scripts/sync-print-links.mjs --dry-run
 *   node scripts/sync-print-links.mjs
 *
 * Use a RESTRICTED key (rk_), not a full secret key (sk_). It needs write on
 * Products, Prices, Payment Links and Shipping Rates, and nothing else. Create
 * one at dashboard.stripe.com/apikeys. Test keys write to your sandbox; nothing
 * here can move real money.
 *
 * Flags:
 *   --dry-run     report what would be created, touch nothing
 *   --prune       also report links whose photograph has left the gallery
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DRY = process.argv.includes('--dry-run');
const PRUNE = process.argv.includes('--prune');

const API = 'https://api.stripe.com/v1';
const KEY = process.env.STRIPE_SECRET_KEY || process.env.STRIPE_API_KEY;

// Bumped only if the shape of print-links.js ever changes.
const LINKS_FILE = join(ROOT, 'print-links.js');

const c = (n, s) => `\x1b[${n}m${s}\x1b[0m`;
const ok = (s) => c(32, s), warn = (s) => c(33, s), bad = (s) => c(31, s), dim = (s) => c(90, s);

function die(msg) { console.error('\n' + bad('✗ ') + msg + '\n'); process.exit(1); }

// ---------------------------------------------------------------- load config
// Both files are plain classic scripts that assign to `window`. Rather than
// parse them — which would rot the moment either file is edited — run them in a
// sandbox with a `window` and read what they produced. One source of truth.
function loadBrowserGlobals(files) {
    const sandbox = { window: {}, location: { href: 'https://www.thetraversal.ca/' }, document: undefined };
    sandbox.self = sandbox.window;
    vm.createContext(sandbox);
    for (const f of files) {
        const src = readFileSync(join(ROOT, f), 'utf8');
        try {
            vm.runInContext(src, sandbox, { filename: f });
        } catch (err) {
            // print-shop.js also contains browser-only runtime that needs a real
            // DOM. The config object is assigned first, so a later DOM failure is
            // expected and harmless here.
            if (!sandbox.window.PRINT_SHOP_CONFIG && !sandbox.window.GALLERY_MANIFEST) {
                die(`could not evaluate ${f}: ${err.message}`);
            }
        }
    }
    return sandbox.window;
}

const W = loadBrowserGlobals(['gallery-manifest.js', 'print-shop.js']);
const manifest = W.GALLERY_MANIFEST;
const cfg = W.PRINT_SHOP_CONFIG;

if (!Array.isArray(manifest)) die('gallery-manifest.js did not produce window.GALLERY_MANIFEST');
if (!cfg) die('print-shop.js did not produce window.PRINT_SHOP_CONFIG');

// Photographs are identified by the .jpg name they had when the first links were
// made, though the files are WebP now; renaming them would orphan every link.
// print-shop.js does the same.
const stripVersion = (src) => String(src).split('?')[0].replace(/\.webp$/i, '.jpg');

const exclude = new Set((cfg.exclude || []).map(stripVersion));
const printable = manifest
    .filter(item => item.type === 'image')
    .map(item => ({ src: stripVersion(item.src), w: item.width, h: item.height }))
    .filter(p => !exclude.has(p.src));

// A readable product name from the file name: gold-021.jpg -> "Gold 021".
function titleFor(src) {
    const base = src.split('/').pop().replace(/\.[a-z0-9]+$/i, '');
    return base.replace(/[-_]+/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
}

// ------------------------------------------------------------------ stripe io
async function stripe(path, params, method = 'POST') {
    if (!KEY) die('STRIPE_SECRET_KEY is not set. Use a restricted key (rk_...).');
    const opts = {
        method,
        headers: {
            Authorization: `Bearer ${KEY}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Stripe-Version': '2026-08-26.dahlia',
        },
    };
    let url = `${API}${path}`;
    const body = params ? encode(params) : '';
    if (method === 'GET') { if (body) url += `?${body}`; }
    else opts.body = body;

    const res = await fetch(url, opts);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
        const e = json.error || {};
        throw new Error(`${res.status} ${e.type || ''} ${e.message || JSON.stringify(json)}`);
    }
    return json;
}

// Stripe wants form encoding with bracketed nesting: a[b][0]=c
function encode(obj, prefix = '', out = []) {
    for (const [k, v] of Object.entries(obj)) {
        if (v === undefined || v === null) continue;
        const key = prefix ? `${prefix}[${k}]` : k;
        if (Array.isArray(v)) v.forEach((item, i) => {
            if (item && typeof item === 'object') encode(item, `${key}[${i}]`, out);
            else out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(item)}`);
        });
        else if (typeof v === 'object') encode(v, key, out);
        else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(v)}`);
    }
    return out.join('&');
}

// Search is eventually consistent, so it can miss something created seconds ago.
// Every lookup here is also backed by the existing print-links.js, which is the
// real guard against duplicates.
async function findByMetadata(resource, meta) {
    const q = Object.entries(meta).map(([k, v]) => `metadata['${k}']:'${v}'`).join(' AND ');
    const r = await stripe(`/${resource}/search`, { query: q, limit: 1 }, 'GET');
    return (r.data && r.data[0]) || null;
}

// ------------------------------------------------------------- existing links
function readExistingLinks() {
    try {
        const src = readFileSync(LINKS_FILE, 'utf8');
        const sandbox = { window: {} };
        vm.createContext(sandbox);
        vm.runInContext(src, sandbox, { filename: 'print-links.js' });
        return sandbox.window.PRINT_LINKS || {};
    } catch (_) {
        return {};                      // first run
    }
}

// ---------------------------------------------------------------- shipping
async function ensureShippingRates() {
    const f = cfg.fulfillment || {};
    const rates = f.shippingRates || [];
    const out = [];
    for (const r of rates) {
        const meta = { traversal_shipping: r.id };
        let rate = null;
        try { rate = await findByMetadata('shipping_rates', meta); } catch (_) { /* search may be unavailable */ }
        if (!rate) {
            if (DRY) { console.log(dim(`   would create shipping rate ${r.id}`)); continue; }
            rate = await stripe('/shipping_rates', {
                display_name: r.label,
                type: 'fixed_amount',
                fixed_amount: { amount: r.amount, currency: cfg.currency },
                delivery_estimate: {
                    minimum: { unit: 'business_day', value: r.minDays },
                    maximum: { unit: 'business_day', value: r.maxDays },
                },
                tax_behavior: 'exclusive',
                metadata: meta,
            });
            console.log(ok('   + ') + `shipping rate ${r.label} ${dim(rate.id)}`);
        }
        out.push(rate.id);
    }
    return out;
}

// ------------------------------------------------------------------- one link
async function ensureLink(photo, tier, shippingRateIds) {
    const meta = { traversal_photo: photo.src, traversal_size: tier.id };
    const size = cfg.printSize(photo.w, photo.h, tier);
    const f = cfg.fulfillment || {};

    // Bail before any network call so --dry-run works with no key at all, which
    // is what makes it useful for checking the catalogue before you have Stripe
    // set up.
    if (DRY) return { created: true, url: null };

    let product = await findByMetadata('products', meta);
    if (!product) {
        product = await stripe('/products', {
            name: `${titleFor(photo.src)} — ${size.label} print`,
            description: cfg.note || undefined,
            images: [`https://www.thetraversal.ca/${photo.src.replace(/\.jpg$/i, '.webp')}`],
            shippable: true,
            tax_code: f.taxCode || undefined,
            metadata: meta,
        });
    }

    // Reuse a price only if it still matches the configured amount; changing a
    // price in print-shop.js must produce a new Price, never silently sell at
    // the old one.
    let price = null;
    const prices = await stripe('/prices', { product: product.id, active: 'true', limit: 100 }, 'GET');
    price = (prices.data || []).find(p =>
        p.unit_amount === tier.amount && p.currency === cfg.currency) || null;

    if (!price) {
        price = await stripe('/prices', {
            product: product.id,
            unit_amount: tier.amount,
            currency: cfg.currency,
            tax_behavior: 'exclusive',
            metadata: meta,
        });
    }

    const params = {
        line_items: [{ price: price.id, quantity: 1, adjustable_quantity: { enabled: true, minimum: 1, maximum: 10 } }],
        metadata: meta,
        shipping_address_collection: { allowed_countries: f.shipTo || ['CA'] },
        allow_promotion_codes: true,
        billing_address_collection: 'auto',
        phone_number_collection: { enabled: false },
    };
    if (shippingRateIds.length) params.shipping_options = shippingRateIds.map(id => ({ shipping_rate: id }));
    if (f.automaticTax) params.automatic_tax = { enabled: true };
    if (f.afterPaymentUrl) params.after_completion = { type: 'redirect', redirect: { url: f.afterPaymentUrl } };

    const link = await stripe('/payment_links', params);
    return { created: true, url: link.url };
}

// ----------------------------------------------------------------------- main
async function main() {
    console.log(`\n  ${printable.length} printable photographs × ${cfg.tiers.length} tiers` +
        `${DRY ? warn('   (dry run — nothing will be created)') : ''}\n`);

    if (exclude.size) console.log(dim(`  excluded: ${[...exclude].map(s => s.split('/').pop()).join(', ')}\n`));

    const links = readExistingLinks();
    const shippingRateIds = KEY && !DRY ? await ensureShippingRates() : [];

    let made = 0, kept = 0, failed = 0;

    for (const photo of printable) {
        for (const tier of cfg.tiers) {
            if (links[photo.src] && links[photo.src][tier.id]) { kept++; continue; }
            const size = cfg.printSize(photo.w, photo.h, tier);
            const label = `${photo.src.split('/').pop()} ${tier.id} (${size.label})`;
            try {
                const { url } = await ensureLink(photo, tier, shippingRateIds);
                if (url) {
                    links[photo.src] = links[photo.src] || {};
                    links[photo.src][tier.id] = url;
                    console.log(ok('  + ') + label + dim(`  ${url}`));
                } else {
                    console.log(dim(`  would create  ${label}`));
                }
                made++;
            } catch (err) {
                console.log(bad('  ✗ ') + label + '  ' + err.message);
                failed++;
            }
        }
    }

    if (PRUNE) {
        const live = new Set(printable.map(p => p.src));
        const orphans = Object.keys(links).filter(k => !live.has(k));
        if (orphans.length) {
            console.log(`\n  ${warn('orphaned')} — no longer in the gallery, links left intact:`);
            orphans.forEach(o => console.log(dim(`    ${o}`)));
            console.log(dim('    (deactivate these in the Stripe Dashboard if you want them dead)'));
        }
    }

    if (!DRY) {
        writeFileSync(LINKS_FILE, renderLinksFile(links));
        console.log(`\n  wrote ${c(36, 'print-links.js')}  —  ${Object.keys(links).length} photographs\n`);
        await auditShipping(shippingRateIds);
    }

    console.log(`  ${ok(String(made))} created   ${dim(String(kept) + ' already had links')}` +
        (failed ? `   ${bad(String(failed) + ' failed')}` : '') + '\n');

    if (failed) process.exit(1);
}

// Shipping is attached at the moment a link is created, and Stripe does not
// allow shipping_options to be added to a link afterwards. So a link made any
// other way — by hand in the Dashboard, or by this script on a run where the
// shipping rates could not be created — is silently a link that charges no
// postage, and nothing about the site would look wrong. Check after every sync.
async function auditShipping(expectedRateIds) {
    let links = [];
    let after = null;
    try {
        do {
            const page = await stripe('/payment_links',
                { limit: 100, ...(after ? { starting_after: after } : {}) }, 'GET');
            links = links.concat(page.data || []);
            after = page.has_more && page.data.length ? page.data[page.data.length - 1].id : null;
        } while (after);
    } catch (err) {
        console.log(dim(`  (could not audit shipping: ${err.message})`));
        return;
    }

    const active = links.filter(l => l.active);
    const missing = active.filter(l => !(l.shipping_options || []).length);
    if (!missing.length) {
        console.log(dim(`  shipping: all ${active.length} active links carry it\n`));
        return;
    }
    console.log(`  ${bad('shipping missing')} on ${missing.length} active link(s) — these charge no postage:`);
    missing.slice(0, 10).forEach(l => {
        const m = l.metadata || {};
        console.log(dim(`    ${(m.traversal_photo || l.id).split('/').pop()} ${m.traversal_size || ''}  ${l.id}`));
    });
    if (missing.length > 10) console.log(dim(`    …and ${missing.length - 10} more`));
    console.log(dim('    Stripe cannot add shipping to an existing link. To fix: deactivate them,'));
    console.log(dim('    delete their entries from print-links.js, and run this again.\n'));
}

function renderLinksFile(links) {
    const sorted = Object.keys(links).sort();
    const body = sorted.map(photo => {
        const sizes = Object.keys(links[photo]).sort()
            .map(s => `        '${s}': '${links[photo][s]}',`).join('\n');
        return `    '${photo}': {\n${sizes}\n    },`;
    }).join('\n');

    // Say plainly which mode these links are in. A file full of buy.stripe.com
    // /test_ URLs looks identical to a live one at a glance, and deploying test
    // links means a shop that takes no money and says nothing is wrong.
    const all = sorted.flatMap(p => Object.values(links[p]));
    const testCount = all.filter(u => u.includes('/test_')).length;
    const mode = testCount === all.length
        ? ` * TEST MODE — all ${all.length} links are test links. They open a real Stripe
 * checkout but CANNOT take real money. Card 4242 4242 4242 4242, any future
 * expiry, any CVC completes a purchase. Do not ship this to the live site
 * expecting sales: re-run the sync with a live key (rk_live_) to replace them.`
        : testCount === 0
        ? ` * LIVE MODE — all ${all.length} links take real payments.`
        : ` * ⚠ MIXED MODE — ${testCount} of ${all.length} links are test links and the rest are
 * live. That is almost certainly a mistake. Re-run the sync with a single key.`;

    return `/**
 * GENERATED — do not edit by hand.
 *
 * Written by scripts/sync-print-links.mjs. Maps each photograph to its Stripe
 * Payment Link per tier. These URLs are public by design: they are the same
 * links you could paste into an email, and they carry no secret.
 *
${mode}
 *
 * To refresh after adding work to the gallery:
 *   node scripts/sync-print-links.mjs
 *
 * ${sorted.length} photographs · last written ${new Date().toISOString().split('T')[0]}
 */

window.PRINT_LINKS = {
${body}
};
`;
}

main().catch(err => die(err.stack || err.message));
