# Public website fonts

- **Pretendard Variable 1.3.9** (100–900) from [Pretendard](https://github.com/orioncactus/pretendard), under the [SIL Open Font License](OFL-Pretendard.txt).
- **Noto Serif CJK KR Bold** (700), the Korean edition of the Source Han Serif design, from [Noto CJK](https://github.com/notofonts/noto-cjk), under the [SIL Open Font License](OFL-Noto-Serif.txt).

Both families are self-hosted WOFF2 subsets. Internal family names are Taejang UI and Taejang Serif to comply with the font licenses. Unicode ranges load the common Korean glyphs first and request other subsets when needed. Characters outside these subsets use the Korean system fallback. Only the heading subset for the home and partnership landing pages is preloaded.

The font faces use `font-display: optional` so text keeps the face used for the first paint when a file is late. Each WOFF2 file is fresh in the browser for seven days. Use a new filename if font bytes change so visitors get the new file promptly.

The additional title subset `taejang-serif-titles-v1.woff2` contains 276 characters
from the existing extra ranges that appeared in headings on the 44 built public
pages. It uses the Korean bold face in Noto Serif CJK 2.003 under the included
OFL. Glyph outlines and advance widths were compared with the original subsets.
The CSS unicode ranges are disjoint. Other characters, including future ERP
headings, still load their original subsets. No font tools are needed at build time.
