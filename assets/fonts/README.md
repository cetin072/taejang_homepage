# Public website fonts

- **Pretendard Variable 1.3.9** (100–900) from [Pretendard](https://github.com/orioncactus/pretendard), under the [SIL Open Font License](OFL-Pretendard.txt).
- **Noto Serif CJK KR Bold** (700), the Korean edition of the Source Han Serif design, from [Noto CJK](https://github.com/notofonts/noto-cjk), under the [SIL Open Font License](OFL-Noto-Serif.txt).

Both families are self-hosted WOFF2 subsets. Internal family names are Taejang UI and Taejang Serif to comply with the font licenses. The public build embeds common, headline, title and public-v1 WOFF2 subsets
as data URLs in the shared styles.css. This replaces the standalone headline
preload. Core text and controls work with JavaScript disabled and do not
wait for separate font requests. New content outside the first-paint ranges
can request extra subsets with font-display: swap. Unsupported characters
use the Korean system fallback. When changing external WOFF2 bytes, change
their filename to avoid reusing the seven-day cached asset.

The public-v1 files are narrower subsets of the corresponding extra-N files,
made with fontTools.subset from the Hangul and punctuation used in the
public pages, menu, catalog and news sample. Keep the original fonts and
their OFL notices. The UI subsets retain the variable weight axis. For
future updates, collect characters by computed family and intersect with
each extra font's original range (exclude common and titles). Subset the
matching original with pyftsubset --flavor=woff2, give the new set a versioned
filename, and move the selected Unicode ranges from the extra face into the
new face. Run the delayed-font browser test against the built output.
No font tooling is required during deployment.

The additional title subset `taejang-serif-titles-v1.woff2` contains 276 characters
from the existing extra ranges that appeared in headings on the 44 built public
pages. It uses the Korean bold face in Noto Serif CJK 2.003 under the included
OFL. Glyph outlines and advance widths were compared with the original subsets.
The CSS unicode ranges are disjoint. Other characters, including future ERP
headings, still load their original subsets. No font tools are needed at build time.
