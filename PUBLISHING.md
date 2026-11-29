# Publishing notes (not part of the Store page)

Status on 28 Nov 2026: built and tested on this PC only. **Not uploaded, priced or published.** Follow the `apify-publish` skill.

## Tested here

16 tests pass: matching rules, all/any, keep and fill, a 200,000-row speed check, and whole runs with practice charging, including the spending limit, resurrecting without double charges, and the untouched example input.

## Not tested yet (needs Apify)

Docker build; untouched example input there; reading other runs' datasets with Limited permissions, including several chosen in the picker and one from an integration; stop and resurrect with a saved price; memory and cost at 100,000 and 1,000,000 rows; the 1,000,000 limit itself.

Note: the example rows are prefilled so Apify's daily test has something to run. A user who adds datasets and forgets to clear them gets 2 extra rows. Check how the form behaves.

## Rivals (be honest about these)

- `lukaskrivka/dedup-datasets-limited-permissions`: free, 593 monthly users, 35.5% of runs succeeded (27 Nov).
- `saliga/dataset-merge-dedupe` (57) and `tidydata/merge-dedupe-datasets` (55), both about 99% success and **with more features**: file inputs (CSV, Excel, Google Sheets), filters, joins, exports. saliga also accepts the free Actor's input. This Actor is simpler. Expect it to be hard to win users.

## Price (provisional)

Event `unique-row`, title **Unique row**. Rivals listed $0.00025 to $0.00075 per row on 27 Nov. Suggest **$0.0003**, after measuring running cost. Remove the automatic **Result** charge, or users pay twice per row. The minimum run limit must cover the start fee plus one row.
