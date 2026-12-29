# The Traversal

A film photography portfolio by Jacob Nadal — landscapes and quiet moments,
shot mostly on 35mm.

**Live:** [www.thetraversal.ca](https://www.thetraversal.ca)

![The Traversal](assets/photos/01.webp)

## The site

Two pages, no build step, no framework.

- **`index.html`** — the landing sequence. Full-bleed photographs and silent
  loops in an endless loop; one swipe, scroll or key press moves one slide.
  Click or tap anywhere to enter.
- **`mosaic.html`** — the gallery. A masonry of everything, with a lightbox for
  photographs and fullscreen playback for films.
- **`gallery-manifest.js`** — what is in the mosaic and which column each piece
  sits in, for each size of screen.
- **`scripts/cms/`** — the editor that arranges both pages. Runs on this Mac only.

Plain HTML, CSS and JavaScript. Cormorant Garamond and Darker Grotesque from
Google Fonts. Deployed from `main` to GitHub Pages.

## Layout

```
├── index.html              landing sequence
├── mosaic.html             gallery
├── gallery-manifest.js     gallery contents and arrangement
├── assets/                 everything the site serves
│   ├── photos/             web-sized photographs (WebP, long edge 2200px)
│   │   └── sized/          800w and 1200w copies for the gallery tiles
│   ├── video/              web-sized loops (long edge 1920px)
│   │   └── mobile/         portrait crops, landing page only
│   ├── posters/            first frame of each loop
│   └── site/               favicon, about portrait, link-preview image
├── scripts/
│   ├── cms/                the editor: double-click open.command
│   ├── codec.mjs           resizing and compression, with Squoosh's codecs
│   ├── optimize-photos.mjs _masters/photos → assets/photos (+ sized copies)
│   ├── poster.mjs          first frame of a clip → its poster
│   ├── make-og-image.mjs   assets/site/og-image.jpg, the link-preview card
│   ├── encode-video.sh     _masters/video  → assets/video + posters
│   └── curate-order.py     suggests a running order for visual variety
└── _masters/               originals — git-ignored, never published
```

`assets/` holds only web copies, generated from `_masters/` by the scripts. The
early numbered photographs (`01` to `32`) are links into `_masters/photos-original/`,
where the lab's own file names are kept. Nine photographs have no scan here, only
the 2200px copy that was on the site, kept as their master: `33`, `bar-tartare`,
`cass-and-aiden`, the four `ellipsis-` ones, `ethan-and-roman` and
`man-under-snowy-mountain`. Drop the real scan over one in `_masters/photos/` and
run `node scripts/optimize-photos.mjs --force <name>` to improve it.

## Editing the site

Double-click **`scripts/cms/open.command`** (or run `node scripts/cms/server.mjs`).
The editor opens in the browser; leave its Terminal window open while you work.

- **Mosaic** and **Landing** pick the page. **Desktop**, **Large screen**, **iPad**
  and **Phone** pick the screen.
- Drag photographs on the page itself. Other columns stay as they are, and each
  column shows how far short of the longest it ends.
- Other screens follow Desktop until you change one, and then keep their own
  arrangement (marked with a dot). **Reset to Desktop** makes one follow again.
- Click a photograph for its caption (shown on hover, and under the opened
  photograph) and its alt text (read by screen readers and image search). Words
  are shared by every screen.
- On the landing page, drag the picture itself, or the frame over it on the right,
  to choose what shows when a screen crops it. Each screen has its own crop.
- Drop photographs or films on the window to add them. They wait on the left, with
  anything removed, until you drag them in. Nothing is ever deleted.
- **Save** writes the files on this Mac. **Publish** commits just those files and
  pushes them to GitHub, after showing what will go.

| Screen | Width | Columns |
|---|---|---|
| Phone | to 520px | 1 |
| iPad | 521–1000px | 2 |
| Desktop | 1001–1599px | 3 |
| Large screen | 1600px and up | 4 |

Width alone decides, so an iPad held sideways gets Desktop, and a phone held
sideways gets the iPad mosaic. The landing page keeps the slides it opened with.

Unsaved changes are kept in `_masters/cms/`, with the words of unused work.

### By hand

The editor only rewrites the parts of `gallery-manifest.js`, `index.html` and
`mosaic.html` between `CMS:` markers, and reads hand edits back.

```bash
node scripts/optimize-photos.mjs      # photographs in _masters/photos
./scripts/encode-video.sh             # films in _masters/video
```

Both skip anything already built; pass `--force` to redo. Photographs come out
upright, in sRGB, at 2200px on the long edge as WebP, plus 800px- and 1200px-wide
copies in `assets/photos/sized/` that the gallery tiles load instead.
Films come out at 1920px on the long edge with a keyframe every second, and a
poster taken from their own first frame.

A piece needs a line in the list (path, real pixel size, tint, alt text, caption)
and its path in a column of `GALLERY_LAYOUTS`. If you replace an existing file,
bump `ASSET_VERSION`; if you edit the manifest, bump the `?v=` on its `<script>`
tag in `mosaic.html`.

## Suggesting an order

```bash
python3 scripts/curate-order.py
```

This measures each photograph (colour, tone, saturation, hue, shape) and proposes
an order in which no two similar tiles touch at any width, films stay spread out,
and the tops of the columns contrast. It takes a few minutes and changes nothing.

A screen that follows Desktop reads Desktop's columns one after another and cuts
that run into its own number of columns, as evenly as it can.

Photographs are named after the film stock they were shot on
(`portra-008.webp`, `gold-021.webp`, `cinestill400d-030.webp`); the earlier
numbered scans keep their original names.

## The landing sequence

Edit it with the editor's **Landing** tab. The slides live between the
`CMS:SLIDES` markers in `index.html`: `LANDING_LIBRARY` holds each slide's media
and words, and `LANDING_LAYOUTS` the order for each screen. Films are named by
slug and resolved at runtime to the right encode.

A clip needs its landscape encode and poster, plus a portrait crop for phones
(`assets/video/mobile/<name>.mp4` and `assets/posters/<name>-m.webp`).
`object-fit: cover` otherwise reduces a 16:9 frame to a narrow strip and upscales
it, which costs more visible quality than the codec does. Saving in the editor cuts
any crop that is missing, one for each position chosen.

## The work page

`mosaic.html#work` is a second panel over the mosaic, headed by the names of the
collaborators. Each film is a block of six columns with the film as a large tile
(a silent loop that swaps to the YouTube player on click) and the credits set as
a tile of their own. A film with cuts gets its stills packed around it; a
single-take film (`.work-single`) gets one uninterrupted frame instead, since
stills from one shot would imply an edit that isn't there. The markup is in `mosaic.html`; each tile is placed with
`grid-area`. Stills, loops and posters live in `assets/work/`, cut from the
films kept in `_masters/work/`. Landscape stills are 1280×720, portrait crops
960×1080 (the shape of a 2×4 block), loops 1280px wide with no audio.

## Running it locally

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. There is nothing to install or compile.

## Requirements for the scripts

```bash
brew install ffmpeg node
npm install --prefix scripts          # image tools; open.command does this itself
python3 -m pip install Pillow         # only for curate-order.py
```

Pictures are resized and compressed with the codecs behind
[Squoosh](https://squoosh.app), published for Node as jSquash: Lanczos3 in linear
light, then WebP at quality 85 (`scripts/codec.mjs`). Squoosh has no video codecs;
films are H.264 from ffmpeg.

## Contact

Jacob Nadal — jacob24@rogers.com — Vancouver, British Columbia
[@thetraversal](https://www.instagram.com/thetraversal/)

## License

MIT — see [LICENSE](LICENSE).

---

*© 2026 Jacob Nadal*
