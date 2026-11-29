# Merge Datasets & Remove Duplicates

Combine the results of several scraper runs into **one clean list**. Rows match even when a link, email or phone number is **written differently**. **Duplicates are free**: you pay only for the unique rows written.

**What you get**

- 🔗 **Smart matching:** `http://www.site.com/a/?utm_source=x` equals `https://site.com/a`. Emails ignore capitals; phone fields compare digits only.
- 🧩 **All or any:** require every chosen field to match, or let one shared field (email **or** phone) join rows.
- ⭐ **Keep the best row:** the first, the last, or the most complete one.
- 🩹 **Fill gaps:** copy values the kept row is missing from its duplicates. Existing values aren't replaced.
- 🛑 **Typo protection:** if no row has a value in a field you named, the run stops before writing or charging anything.
- 🧾 **Data stays as it was:** nested fields and values are passed through unchanged.

## How to use it

1. Choose your datasets in **Datasets**, and clear the example in **Rows**.
2. In **Compare these fields**, name what makes two rows the same, such as `url`. Leave it empty to compare whole rows.
3. Run it, then download the unique rows as CSV, Excel or JSON.

To run it after a scraper, add it as an integration on that Actor. In the integration's **JSON** tab include `"datasetId": "{{resource.defaultDatasetId}}"`, and clear the example rows.

## Input example

```json
{
    "datasetIds": ["FIRST_DATASET_ID", "SECOND_DATASET_ID"],
    "fields": ["email", "phone"],
    "matchMode": "any",
    "keep": "most-complete",
    "fillEmptyFields": true
}
```

## How matching works

| In | Treated as the same |
|---|---|
| Web links | `http`/`https`, `www.`, a final `/`, tracking parameters, parameter order, `#section`. The path stays case-sensitive. |
| Emails | Capitals and surrounding spaces |
| Fields with "phone", "mobile", "whatsapp" or "tel" in the name | Spaces, dashes, brackets and `+` (6 digits or more). A number with a country code does **not** match the same number without it. |
| Other text | Extra spaces, and capitals if **Ignore capital letters** is on |

Turn off **Treat different spellings as the same** to compare values exactly.

- A row with nothing in any compared field is never removed.
- With **All fields must match**, a field that is empty in both rows counts as the same, as long as another compared field has a value.
- With **Any one field is enough**, rows can join in a chain: A shares an email with B, and B shares a phone with C, so all three become one. Check that your fields identify one thing each; a shared company phone would join different people.

## Output

The unique rows, in the order they were read. With **Fill gaps** on, a row that had duplicates is written when its last duplicate has been read. A summary is saved as `OUTPUT`:

```json
{ "rowsRead": 3200, "uniqueRows": 2300, "duplicatesRemoved": 900, "rowsWritten": 2300 }
```

## Pricing

You pay for each unique row written. Removed duplicates are free. Platform usage is included. See the price on this page. If your maximum cost is reached, the run stops; resurrect it with a higher limit to get the rest. A run cut off at the exact moment of saving may repeat up to one batch of 500 rows.

## Limits

- Up to 1,000,000 rows per run. Give very large jobs more memory.
- It reads Apify datasets and pasted JSON rows. It doesn't read Excel or CSV files, or join tables.
- Matching is not "fuzzy": spelling mistakes in names are not matched.
