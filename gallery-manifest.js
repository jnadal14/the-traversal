/**
 * Gallery order. This file is the only place the mosaic's contents are defined —
 * edit it to add, remove or reorder work.
 *
 *   image('assets/photos/name.jpg', width, height, '#tint', 'alt text')
 *   video('assets/video/name.mp4', width, height, '#tint')
 *
 * The width and height are the file's real pixel dimensions. They reserve each
 * tile at the correct shape before its media loads, so the masonry never shifts
 * under the reader while they scroll. Get them with:
 *
 *   sips -g pixelWidth -g pixelHeight assets/photos/name.jpg
 *
 * Adding new work:
 *   1. Drop the originals in _masters/photos/ or _masters/video/ (git-ignored).
 *   2. python3 scripts/optimize-photos.py     — writes assets/photos/
 *      ./scripts/encode-video.sh              — writes assets/video/ + posters
 *   3. Add a line below and bump ASSET_VERSION.
 *
 * Vertical clips stay vertical: pass their real dimensions and they occupy a tall
 * tile in the masonry instead of being cropped to a letterbox.
 *
 * Alt text is what a screen reader says and what image search indexes, so
 * describe what is in the frame and, where it is known, the place. Entries
 * marked check name a place that was inferred, not confirmed.
 */
window.GALLERY_MANIFEST = (() => {
    // Bump whenever a file under assets/ is replaced, so browsers refetch.
    const ASSET_VERSION = '20260827';
    const v = (src) => `${src}?v=${ASSET_VERSION}`;

    // `tint` is the photograph's own mean colour. The tile is painted with it
    // before the media arrives, so a slow connection shows the picture's colour
    // rather than a white hole, and the image fades in over its own average.
    // scripts/curate-order.py measures it.
    // srcset offers the 800w/1200w copies scripts/optimize-photos.py writes to
    // assets/photos/sized/, plus the full file at its real width. A tile is
    // ~460 CSS px wide, so the full file was four times what it could show.
    // `src` stays the full photograph: the lightbox opens it, and the print
    // shop identifies a picture by it.
    const sized = (src, w) => v(src.replace(/^assets\/photos\/(.+)\.jpg$/i, `assets/photos/sized/$1-${w}.jpg`));
    const image = (src, width, height, tint, alt) => ({
        type: 'image',
        src: v(src),
        srcset: `${sized(src, 800)} 800w, ${sized(src, 1200)} 1200w, ${v(src)} ${width}w`,
        width,
        height,
        tint,
        alt,
    });

    // Poster path mirrors the clip's own name, written by scripts/encode-video.sh.
    const video = (src, width = 16, height = 9, tint) => ({
        type: 'video',
        src: v(src),
        poster: v(src.replace('assets/video/', 'assets/posters/').replace(/\.mp4$/i, '.jpg')),
        width,
        height,
        tint,
    });

    return [
        image('assets/photos/bar-tartare.jpg', 2200, 1458, '#2f0a06', 'Wine fridges glowing red behind the bar at Bar Tartare'),
        video('assets/video/garibaldi.mp4', 1080, 1920, '#3c442f'),
        image('assets/photos/portra-012.jpg', 2200, 1470, '#7b7c79', 'A woman in a black top reclining on dark fur against a pale wall'),
        image('assets/photos/kodakpro-028.jpg', 1470, 2200, '#201b11', 'A man in a black suit and red sunglasses sitting on a tree stump in the forest'),
        image('assets/photos/ellipsis-room.jpg', 2200, 1458, '#6c807f', 'Diners at red chairs beneath a slanted glass roof in a bright concrete room'),
        image('assets/photos/ethan-and-roman.jpg', 2200, 1458, '#4d4028', 'Ethan and Roman standing behind a bar under green light'),
        image('assets/photos/08.jpg', 1760, 2200, '#4c5d5e', 'Snowy ski runs on a mountainside behind tall evergreens, Whistler'), /* check */
        video('assets/video/fire-lookout-1.mp4', 1920, 1080, '#5c4740'),
        image('assets/photos/19.jpg', 2000, 1325, '#736e4a', 'The sun setting over the ocean behind distant islands, waves washing up the beach'),
        image('assets/photos/gc-013.jpg', 2200, 1470, '#443738', 'A figure silhouetted on a bench beneath trees, watching a pink sunset over the water and anchored ships'),
        image('assets/photos/gc-003.jpg', 2200, 1470, '#68715d', 'Palm trees and yellow flowers on the seawall at English Bay, Vancouver, with freighters offshore'), /* check */
        video('assets/video/awaga-1.mp4', 1920, 1080, '#5f3e3a'),
        image('assets/photos/07.jpg', 2000, 1325, '#5d563c', 'A wet gravel path along a coastal bluff at sunset, trees silhouetted against the sky'),
        image('assets/photos/03.jpg', 2000, 1325, '#5e6e72', 'Snow-streaked peaks and ridgelines seen from the summit of King\'s Peak, Strathcona Provincial Park'),
        image('assets/photos/gc-026.jpg', 1470, 2200, '#3f3b28', 'A smiling man in a blue cap standing beneath a flowering tree in front of a house'),
        image('assets/photos/24.jpg', 2000, 1325, '#57554f', 'Diagonal shadows of a glass roof falling across a wall above a counter'),
        video('assets/video/pacific-spirit.mp4', 1080, 1920, '#2e2b29'),
        image('assets/photos/02.jpg', 2000, 1124, '#60858f', 'A long blue lake below snow-capped mountains, seen from a steep rocky slope'),
        image('assets/photos/13.jpg', 2000, 1325, '#5c4842', 'Orange and violet clouds over a dark mountain range at dusk'),
        image('assets/photos/01.jpg', 2000, 2500, '#696f6c', 'Takakkaw Falls dropping down a cliff face beneath a glacier, Yoho National Park'),
        image('assets/photos/ellipsis-heart.jpg', 2200, 1467, '#4d1c07', 'A woman making a heart with her hands, its shadow cast on a glowing orange wall'),
        image('assets/photos/portra-036.jpg', 2200, 1470, '#686457', 'Clusters of white cherry blossom on a mossy branch'),
        video('assets/video/abott-1.mp4', 1920, 1080, '#3e404e'),
        image('assets/photos/gold-015.jpg', 2200, 1470, '#533e21', 'A young woman in a hammock with hoop earrings, looking into the camera'),
        image('assets/photos/16.jpg', 2000, 1325, '#6f6b62', 'A streaked sunset sky over mountains and a calm shoreline, two small figures on a sandbar'),
        image('assets/photos/cass-and-aiden.jpg', 2200, 1458, '#1c362e', 'Cass leaning over a pool table to take a shot while Aiden watches, cover art for Dirty Aesthetic\'s Back to Me'),
        image('assets/photos/10.jpg', 2000, 1124, '#6a6e6d', 'Pink alpine flowers on a rocky ridge above a turquoise lake and snowy peaks'),
        image('assets/photos/gold-021.jpg', 1470, 2200, '#573e10', 'Sunlight through a window falling in bright bars across a wooden wall, with a person\'s shadow'),
        video('assets/video/abott-2.mp4', 1920, 1080, '#574e61'),
        image('assets/photos/32.jpg', 1760, 2200, '#392b10', 'The illuminated altar canopy, organ pipes and stained glass inside the Sagrada Família, Barcelona'), /* check */
        image('assets/photos/25.jpg', 2000, 1325, '#738685', 'A glacial valley with a small turquoise pond and light breaking through cloud over the peaks'),
        image('assets/photos/33.jpg', 1760, 2200, '#1f2424', 'A person silhouetted in a cabin window frame, looking out over a lake and trees'),
        image('assets/photos/man-under-snowy-mountain.jpg', 2200, 1458, '#8597a8', 'A lone figure standing in deep snow beneath a rocky peak during avalanche safety training near Whistler'),
        video('assets/video/saskatchewan-2.mp4', 1920, 1080, '#3f391b'),
        image('assets/photos/21.jpg', 1760, 2200, '#718a92', 'Wind turbines over a golden wheat field under a blue sky'),
        image('assets/photos/ellipsis-light.jpg', 1760, 2200, '#813107', 'A large red and yellow circle of light glowing over a dark room'),
        image('assets/photos/11.jpg', 2000, 1325, '#212d2d', 'A highway through snowy mountains seen through a car windshield'),
        image('assets/photos/cinestill400d-030.jpg', 1760, 2200, '#77797e', 'Pink cherry blossom branches against a blue sky'),
        image('assets/photos/22.jpg', 2000, 1325, '#261c09', 'A triangular doorway glowing amber at the end of a dark lobby lined with plants'),
        image('assets/photos/cinestill400d-039.jpg', 2087, 2200, '#918d86', 'A videographer filming a woman in a black dress in a white studio'),
        video('assets/video/fire-lookout-2.mp4', 1920, 1080, '#3c2b28'),
        image('assets/photos/gold-029.jpg', 2200, 1470, '#799095', 'A hiker standing on a rocky summit above forested mountains and an inlet'),
        image('assets/photos/05.jpg', 1760, 2200, '#341c08', 'Light pouring through stained glass between the columns of the Sagrada Família, Barcelona'), /* check */
        image('assets/photos/gold-030.jpg', 2200, 1470, '#616e74', 'A rainbow over forested mountains and a lake beneath low cloud'),
        image('assets/photos/29.jpg', 2000, 1325, '#39362e', 'Shelves of liquor bottles behind a bar, softly out of focus'),
        image('assets/photos/portra-006.jpg', 1469, 2200, '#998374', 'A woman with long hair in a black top, looking down, against a pale wall'),
        video('assets/video/icefields-2.mp4', 1920, 1080, '#4c4857'),
        image('assets/photos/gold-032.jpg', 2200, 1470, '#5b4935', 'The sun setting over layered mountain ridges and a lake'),
        image('assets/photos/04.jpg', 2000, 1325, '#627e82', 'A turquoise lake winding through a valley between snow-streaked mountains'),
        image('assets/photos/portra-008.jpg', 2200, 1470, '#524231', 'A woman holding a small mirror while a camera operator films her'),
        image('assets/photos/27.jpg', 1760, 2200, '#555e5a', 'A jagged snow-covered peak in cloud above a green alpine meadow'),
        image('assets/photos/14.jpg', 2000, 1325, '#555148', 'Rugged rock peaks framed by branches above a dark forest, Valley of the Ten Peaks, Banff National Park'), /* check */
        image('assets/photos/kodakpro-017.jpg', 1470, 2200, '#14130d', 'The headlight of a car glowing in the dark'),
        video('assets/video/saskatchewan-1.mp4', 1920, 1080, '#6b6773'),
        image('assets/photos/gold-051.jpg', 1470, 2200, '#4f5846', 'A woman photographing the ivy-covered Sylvia Hotel from across the street, Vancouver'),
        image('assets/photos/26.jpg', 2000, 1325, '#63584f', 'A smiling woman in a cap and patterned fleece resting her head on her hands'),
        image('assets/photos/15.jpg', 1760, 2200, '#3a3c39', 'Trees silhouetted on a ridge against an orange and blue dusk sky'),
        image('assets/photos/cinestill400d-037.jpg', 1470, 2200, '#80715e', 'A cyclist riding beneath a cherry tree in full bloom on a residential street'),
        image('assets/photos/28.jpg', 2000, 1325, '#424741', 'A forest path leading toward a glacier-capped mountain, Lake Louise, Banff National Park'), /* check */
        image('assets/photos/ellipsis-corner.jpg', 1458, 2200, '#787d79', 'Window shadows across a white wall above red chairs and a small table'),
        video('assets/video/icefields-1.mp4', 1920, 1080, '#484142'),
        image('assets/photos/18.jpg', 1760, 2200, '#675d44', 'A car with two kayaks on its roof parked among trees under a pink evening sky'),
        image('assets/photos/06.jpg', 2000, 1325, '#726f6c', 'Pink fireweed in front of rocky alpine ridges, Kokanee Glacier Provincial Park'),
        image('assets/photos/portra-026.jpg', 1760, 2200, '#33352e', 'A person sitting with a dog beneath flowering cherry trees in a park'),
    ];
})();
