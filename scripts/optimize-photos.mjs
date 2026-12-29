#!/usr/bin/env node
/**
 * Originals -> web copies, with Squoosh's codecs (see codec.mjs).
 *
 *   node scripts/optimize-photos.mjs [--force] [name ...]
 *
 *   _masters/photos/        -> assets/photos/name.webp          2200px long edge
 *                           -> assets/photos/sized/name-800.webp, name-1200.webp
 *   _masters/work/stills/   -> assets/work/name.webp            same size
 *   assets/site/about.jpg   -> assets/site/about-800.webp
 *
 * Skips what is already built. With names (as published: portra-041), builds
 * only those. Originals are never touched, so this is always safe to repeat.
 *
 * The sized copies are widths, not long edges, because srcset describes width.
 * A gallery tile is ~460 CSS px at every desktop breakpoint, so ~950 device px
 * on a sharp screen, and a one-column phone wants ~1170: 1200 serves both and
 * 800 covers ordinary screens. The lightbox and landing page use the full file.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { basename, dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webName } from './names.mjs';

const ROOT = process.env.CMS_ROOT || dirname(dirname(fileURLToPath(import.meta.url)));
const MAX_EDGE = 2200;
const WIDTHS = [800, 1200];
const args = process.argv.slice(2);
const force = args.includes('--force');
const wanted = args.filter(a => !a.startsWith('--'));

const PICTURE = /\.(jpe?g|png|tiff?)$/i;
const list = (dir) => (existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir)) : [])
    .filter(f => PICTURE.test(f) && !f.startsWith('.')).sort().map(f => join(ROOT, dir, f));

const jobs = [
    ...list('_masters/photos').map(src => ({ name: webName(basename(src)), src, kind: 'photo' })),
    ...list('_masters/work/stills').map(src => ({ name: basename(src, extname(src)), src, kind: 'still' })),
    { name: 'about', src: join(ROOT, 'assets/site/about.jpg'), kind: 'about' },
].filter(j => (!wanted.length || wanted.includes(j.name)) && existsSync(j.src));

const outputs = ({ name, kind }) => ({
    photo: [`assets/photos/${name}.webp`, ...WIDTHS.map(w => `assets/photos/sized/${name}-${w}.webp`)],
    still: [`assets/work/${name}.webp`],
    about: ['assets/site/about-800.webp'],
}[kind]);
const todo = jobs.filter(j => force || outputs(j).some(f => !existsSync(join(ROOT, f))));
console.log(`  ${jobs.length - todo.length} already built, ${todo.length} to do`);

// The codecs use one core each, so share a long list between a few processes.
const SHARE = 4;
if (todo.length > SHARE && !process.env.OPTIMIZE_CHILD) {
    const parts = Array.from({ length: SHARE }, (_, i) => todo.filter((_, k) => k % SHARE === i).map(j => j.name));
    const codes = await Promise.all(parts.map(names => new Promise(done => {
        spawn(process.execPath, [fileURLToPath(import.meta.url), ...(force ? ['--force'] : []), ...names],
            { stdio: 'inherit', env: { ...process.env, OPTIMIZE_CHILD: '1' } }).on('close', done);
    })));
    process.exit(codes.some(Boolean) ? 1 : 0);
}
if (!todo.length) process.exit(0);

const { sharp, readPicture, scaleTo, toWebp, RECODE_QUALITY } = await import('./codec.mjs');
const write = (file, data) => {
    mkdirSync(dirname(join(ROOT, file)), { recursive: true });
    writeFileSync(join(ROOT, file), data);
    console.log(`  ok     ${relative('assets', file).padEnd(44)} ${Math.round(data.length / 1024)} KB`);
};
for (const job of todo) {
    const [full, ...copies] = outputs(job);
    const missing = (f) => force || !existsSync(join(ROOT, f));
    const picture = await readPicture(job.src);
    if (job.kind === 'about') { write(full, await toWebp(await scaleTo(picture, 800))); continue; }
    if (job.kind === 'still') { write(full, await toWebp(picture, /\.jpe?g$/i.test(job.src) ? RECODE_QUALITY : undefined)); continue; }

    // A photograph already on the site keeps the exact size it has there: the
    // gallery's data records it, and tiles are laid out from it.
    const published = [full, full.replace(/\.webp$/, '.jpg')].map(f => join(ROOT, f)).find(existsSync);
    let width, height;
    if (published) ({ width, height } = await sharp(published).metadata());
    else {
        const scale = Math.min(1, MAX_EDGE / Math.max(picture.width, picture.height));
        [width, height] = [picture.width, picture.height].map(n => Math.round(n * scale));
    }
    if (missing(full)) {
        const small = picture.width <= width;
        const lossy = /\.jpe?g$/i.test(job.src);
        write(full, await toWebp(await scaleTo(picture, width, height), small && lossy ? RECODE_QUALITY : undefined));
    }
    for (const [i, w] of WIDTHS.entries()) {
        if (missing(copies[i])) write(copies[i], await toWebp(await scaleTo(picture, w, Math.round(height * w / width))));
    }
}
