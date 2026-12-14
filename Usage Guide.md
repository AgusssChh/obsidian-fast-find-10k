# Fast Find 10K Extended — Usage Guide

Based on Fast Find 10K by Simon Späti: https://github.com/ssp-data/obsidian-fast-find-10k
Extended fork (v0.3.0) maintained by AgusssChh: https://github.com/AgusssChh/obsidian-fast-find-10k

## Opening the search

- Click the ribbon icon, run the **Fast Find: Search** command, or bind a hotkey to it.
- Navigation defaults: `Ctrl+J/K` move between rows, `Alt+J/K` scroll the preview, `Alt+H/L` switch panels, `Mod+Enter` opens in a new tab. Every action is listed in the in-app help and can be rebound in Obsidian's hotkey settings.

## Query basics

- Type words in any order; all typed words are required (short stopwords such as `a`, `the`, `of` are only scored, never required).
- `"quoted phrase"` requires adjacent words.
- `#tag` filters by tag, `path:` by path fragment, `-word` excludes a word, and `[key]` / `[key:value]` filter frontmatter properties.

## Languages and transitive dictionaries

- Press `Ctrl+L` in the search (or enable language expansion in Settings) to expand queries through dictionary alternatives.
- Dictionary syntax is `word: other, words` or `word = other`. Built-in English ↔ Spanish pairs live in `crates/ff10k-core/dict/es.txt`.
- Groups are chained transitively through shared single-word entries. For example `house: casa` plus `casa: 房子` puts `house`, `casa` and the Chinese characters `房`/`子` in one group, so `house` also reaches notes containing `房子`. Separate Chinese characters individually when writing multi-character Chinese words in a dictionary.
- Multi-word members such as `open source` are matched as adjacent phrases.

## Ranking and format weights

- Tiers: 1 title/alias, 2 headings, 3 content, 4 partial, 5 semantic. Exact/prefix hits precede fuzzy-only hits inside a tier.
- Settings → Fast Find → Ranking exposes field weights, downranked folders, fuzzy tolerance, and **format weights** (0–3, default 1). Each weight multiplies a file's penalty: lower values downrank that format, higher values boost it, and `0` gives it no score contribution. Format weights cover `note`, `base`, `canvas`, `drawing`, `pdf`, `image`, `office` and `other`.

## Credits

- Fast Find 10K by Simon Späti — https://github.com/ssp-data/obsidian-fast-find-10k (MIT).
- Extended fork by AgusssChh — https://github.com/AgusssChh/obsidian-fast-find-10k.
