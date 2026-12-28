# Data diff

Find the field that changed, even when records moved. The opening example uses invented service configurations. Switch **Match by** from `service` to **Array index** to see the noise matching by key removes.

## Review a workspace change

In Apple Pi, choose **Workspace history**. Pick a shared state key, choose two revisions and click **Compare**. The picker starts with the latest pair. Search matches part of a key; it shows the 100 most recently changed matches with at least two revisions and up to 200 revisions per key. Only `workspace` state appears, not task or agent state.

The page reads history on demand with `applePi.sql`. Later writes don’t move your comparison. Open either revision chip to inspect the saved record. Expand a difference and choose **Draft question** to put a question, both revision references and the field’s JSON Pointers in the Apple Pi composer. You can edit or discard the draft. Only you send it.

## Compare local JSON

Choose **New JSON** (or **New comparison** if you open `Data diff.html` directly in a browser). Paste JSON, open a UTF-8 file or drop one file on each side, then choose **Compare**. These inputs stay in page memory. They aren’t sent to Apple Pi, included in drafts or saved. Reloading starts over with the example.

## How comparison works

For two top-level arrays of records, choose a shared field with a unique string or number in every row on each side. Numeric `1` and string `"1"` are different IDs. Otherwise arrays compare by index, including nested arrays.

Filter by field, value or change type. Open a row to inspect both source values and their JSON Pointer paths. Each added or removed branch counts once. Missing, `null`, `false` and `0` are distinct. Formatting and object field order don’t matter. Numbers compare by exact decimal value. Duplicate object names are rejected.

Each side supports up to 500,000 UTF-16 code units, 30,000 values and 64 levels of nesting. Unusually long cumulative field paths and exponents over 32 characters are rejected.
