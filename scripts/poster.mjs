#!/usr/bin/env node
/**
 * node scripts/poster.mjs <clip.mp4> <poster.webp> [<clip> <poster> ...]
 *
 * The first frame of an encoded clip, compressed with Squoosh's codecs. Taken
 * from the encode, not the master, so the poster and the first frame of playback
 * are the same picture and the handoff between them cannot be seen.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { readPicture, toWebp } from './codec.mjs';

const args = process.argv.slice(2);
if (!args.length || args.length % 2) { console.error('usage: poster.mjs <clip.mp4> <poster.webp> ...'); process.exit(1); }
for (let i = 0; i < args.length; i += 2) {
    const frame = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', args[i], '-frames:v', '1',
        '-vf', 'scale=in_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=rgb24', '-f', 'image2pipe', '-c:v', 'png', '-'],
    { maxBuffer: 64 * 1024 ** 2 });
    writeFileSync(args[i + 1], await toWebp(await readPicture(frame)));
}
