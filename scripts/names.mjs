/**
 * Portra041.tif -> portra-041. Keeps the film-stock convention the photographs
 * already use; just makes it URL-safe and consistent. Running it on its own
 * output changes nothing, which is what ties a published copy to its original.
 */
export function webName(file) {
    let stem = file.replace(/\.[^.]+$/, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    const m = stem.match(/^(.*?)[\s_-]*(\d{2,4})$/);
    if (m && m[1]) stem = `${m[1]}-${m[2]}`;
    // encode-video.sh drops a trailing CLIP from names, so drop it here first.
    return stem.replace(/[\s_-]*clips?$/i, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'untitled';
}
