# Public website fonts

- **Pretendard Variable 1.3.9** (100–900) from [Pretendard](https://github.com/orioncactus/pretendard), under the [SIL Open Font License](OFL-Pretendard.txt).
- **Noto Serif CJK KR Bold** (700), the Korean edition of the Source Han Serif design, from [Noto CJK](https://github.com/notofonts/noto-cjk), under the [SIL Open Font License](OFL-Noto-Serif.txt).

Both families are self-hosted WOFF2 subsets. Internal family names are Taejang UI and Taejang Serif to comply with the font licenses. Unicode ranges load the common Korean glyphs first and request other subsets when needed. Characters outside these subsets use the Korean system fallback. Only the heading subset for the home and partnership landing pages is preloaded.

UI font faces use `font-display: optional` to keep navigation and button text stable on slow loads. Serif font faces use `font-display: swap` so delayed subsets replace fallback glyphs in headings when they arrive. Each WOFF2 file is fresh in the browser for seven days. Use a new filename if font bytes change so visitors get the new file promptly.
