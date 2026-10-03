# Pinacotheca of Babel

A universal image archive after Jonathan Basile's [Babel Image Archives](https://babelia.libraryofbabel.info/) (2015) and Jorge Luis Borges's "The Library of Babel" (1941). Every picture that fits a format has a numbered shelf. Each picture is computed from its shelf number, and any picture can be searched to find its shelf number.

**Live:** https://myceliation.github.io/babel/

## Rooms

- **Archive**: browse by shelf number, step to neighboring shelves, jump to a random one, or view 1, 4, 16 or 64 shelves at once. The full shelf number is shown in digits, up to 961,755 of them.
- **Search**: drop in, choose or paste any picture to get its shelf number.
- **Sort**: sort the pixels of any shelf by hue, lightness or color number, laid out along rows, columns, a spiral or a space-filling curve. The sort runs as visible merge passes, and the sorted picture has its own shelf.
- **Catalogue**: the smallest archives shown whole (4 × 4 in black and white is 65,536 shelves), or a random sample of a larger one, ordered by shelf number, picture number, lightness, hue, symmetry or busyness.
- **Stacks**: walk the archive as Borges's hexagons. Four walls, five shelves, 32 pictures to a shelf.
- **Procession**: every shelf in order from shelf 0.
- **Spectrum**: all 16,777,216 web colors in an order shuffled per visit, at most three a second.

## Formats

Sizes run from 640 × 416 (the original) down to 2 × 2. Colors are 4,096, 256, 16 grays, or black and white. Each combination is its own archive with its own shelf numbers.

Links can carry a format and a shelf number, for example `https://myceliation.github.io/babel/?f=4x4-bw&n=1234`.

## How it works

A picture in a format is a string of n bits (pixels × bits per pixel), and so is a shelf number. Each archive is a fixed, reversible scramble between them:

- formats over 64 bits use a four-round Feistel network over the two byte halves, where each round XORs one half with an sfc32 keystream seeded by a 128-bit digest of the other half;
- smaller formats use an eight-round Feistel network on two halves of up to 32 bits.

Feistel networks are invertible whatever the round function, so search is exact. Each format is salted with its own size and depth.

The scramble key lives in `src/engine.js` as `KEY`. **Never change it**: every picture would move to a different shelf and every saved shelf number would break.

## Design

The pages follow two references from the early web:

- Steve Krug, *Don't Make Me Think* (New Riders, 2000): the site ID, tabs and page names.
- Patrick J. Lynch and Sarah Horton, [*Web Style Guide*, 2nd edition](https://www.webstyleguide.com/wsg2/) (Yale University Press, 2002): the 760-pixel page, Verdana and Georgia, line length, and the header and footer.

All colors come from the 216-color browser-safe palette.

## Files

- `index.html` — the whole site in one file, served by GitHub Pages
- `src/engine.js` — formats, the scramble, pixel packing, sorting and measures
- `src/app.js` — the interface
- `src/page.html` — markup and styles
- `build.js` — assembles `index.html`
- `test/engine.test.js` — round-trip, exhaustive permutation, arithmetic, path and sort tests

After editing anything in `src/`:

```
node build.js
node test/engine.test.js
```

## Credits

- Original: [Babel Image Archives](https://babelia.libraryofbabel.info/) and [The Library of Babel](https://libraryofbabel.info/) by Jonathan Basile, after Jorge Luis Borges.
- The curve layout follows Jakub Červený's generalized Hilbert curve, gilbert2d.

See `NOTICE`.

## License

[Viral Public License](https://viralpubliclicense.org/VPL.txt). See `LICENSE`.
