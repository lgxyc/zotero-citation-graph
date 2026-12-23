# MinerU document reader

Install this folder as `mineru/` in your agent's skills directory. Keep [SKILL.md](SKILL.md) and this guide together. Reload the agent to discover the skill. No Zotero installation, library access or graph plugin is required.

## Set up the local reader

Check `mineru --version` first. If MinerU 4 is missing and you use [uv](https://docs.astral.sh/uv/), install it in an isolated tool environment.

```sh
uv tool install --python 3.12 "mineru>=4,<5"
mineru --version
mineru server start
```

The background service caches document content locally. Start it only on a machine where that is appropriate. See the [MinerU project](https://github.com/opendatalab/MinerU) for model installation and hardware requirements. The basic CLI can parse a CSV without extra PDF models.

## Try it

Create a new file named `results.csv` with these two lines.

```csv
title,year
A,2025
```

Run `mineru parse "results.csv" --tier flash --json`. Check that `content.content` contains a table with the row A and 2025. Then ask your agent to use MinerU to read the file and report the year for A.

For a paper, try “Use MinerU to check the equation on page 8 of paper.pdf. Quote its assumptions and give me a page or block locator. Keep the file local.”

## Distribution

This archive includes the original [MinerU skill](SKILL.md). Install the MinerU executable and any required models separately. The separately installed software is governed by the [MinerU license](https://github.com/opendatalab/MinerU/blob/master/LICENSE.md).
