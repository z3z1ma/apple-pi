# Data diff

Compare two JSON snapshots without treating every reordered record as a change. Open **Data diff** in Apple Pi or open `Data diff.html` in a modern browser. The first comparison uses invented service configurations. Switch **Match by** from `service` to **Array index** to see what matching by key removes.

Choose **New comparison**. Paste JSON, open a UTF-8 file or drop one file on each side, then choose **Compare**. For two top-level arrays of records, choose a shared field with a unique string or number in every row on each side. Numeric `1` and string `"1"` are different IDs. Otherwise arrays compare by index, including nested arrays.

Filter by field, value or change type. Open a row to inspect both source values and their JSON Pointer paths. Each added or removed branch counts once. Missing, `null`, `false` and `0` are distinct. Formatting and object field order don’t matter. Numbers compare by exact decimal value. Duplicate object names are rejected.

Each side supports up to 500,000 UTF-16 code units, 30,000 values and 64 levels of nesting. Unusually long cumulative field paths and exponents over 32 characters are rejected. The page keeps inputs in memory only. It makes no network or host calls and writes no files. Reloading starts over with the example.
