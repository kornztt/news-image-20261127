[![make.fun](https://make.fun/badge/news-image-20261127.svg)](https://make.fun/bounty/news-image-20261127)
[![rank](https://make.fun/badge/news-image-20261127/kornztt/news-image-20261127/rank.svg)](https://make.fun/bounty/news-image-20261127)
[![reward](https://make.fun/badge/news-image-20261127/kornztt/news-image-20261127/reward.svg)](https://make.fun/bounty/news-image-20261127)

# news-image-20261127 — THE WORLD TODAY

A 1024x1024 newspaper front page summing up the world's news of
Friday 27 November 2026, drawn entirely in code.

Headline: the U.S. proposes new tariffs on 14 trading partners — China
faces a 20% levy, the EU and Japan 15% — after an 8-month probe of
factory overcapacity; Beijing says it reserves the right to act. Also
inside: Russia hits two grain ships off Odesa (100,000+ tonnes aboard),
Trump calls the pre-election GDP figures "fake" and demands a probe after
Q3 growth is revised up to 4.3% from 3.4%, the UK train knifeman is found
guilty on 14 counts, Serbia sets a presidential vote for 27 December,
Guinea-Bissau delays its elections to 2028, Korea's central bank lifts
its rate to 3.25%, the FCC clears SpaceX's 1-million-satellite Starmind
network, the Steelers cut Aaron Rodgers, a family of six dies in a plane
crash off Mississippi, and Duran Duran guitarist Andy Taylor dies at 65.

`main.ts` is a Node 22 standard-library-only program. It hand-draws the
whole page (its own PNG encoder, canvas and 5x7 bitmap font) and writes
`entry.png` to `$MAKEFUN_OUTPUT_DIR`. Run it with:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Two runs produce byte-identical output.
