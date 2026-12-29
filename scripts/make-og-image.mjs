#!/usr/bin/env node
/**
 * Build the link-preview image (Open Graph / Twitter card) for the site.
 *
 * When someone pastes www.thetraversal.ca into iMessage, Slack, Instagram or a
 * search result, the card shows assets/site/og-image.jpg. Every one of those
 * platforms crops toward 1.91:1, so the file is made at exactly 1200x630 rather
 * than letting each of them guess at a portrait photograph.
 *
 * The source is Takakkaw Falls. It is a portrait frame, so a 1.91:1 band through
 * it has to choose what to keep: FOCUS_Y is where the centre of that band sits,
 * as a fraction of the height. 0.70 holds the whole drop of the falls, which is
 * the subject; the middle of the frame (0.5) is mostly cliff face.
 *
 * No text is set on it. The card already prints the title and description
 * beneath the picture, and a clean photograph reads as the work itself.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPicture, scaleTo, sharp, toJpeg } from './codec.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC = join(ROOT, '_masters/photos/01.jpg');
const OUT = 'assets/site/og-image.jpg';
const W = 1200, H = 630, FOCUS_Y = 0.70;

const { width, height } = await sharp(SRC).metadata();
const band = Math.round(width * H / W);
const top = Math.max(0, Math.min(height - band, Math.round(height * FOCUS_Y - band / 2)));
const card = await toJpeg(await scaleTo(await readPicture(SRC, { left: 0, top, width, height: band }), W, H));
writeFileSync(join(ROOT, OUT), card);
console.log(`wrote ${OUT}  ${W}x${H}  ${Math.round(card.length / 1024)} KB`);
