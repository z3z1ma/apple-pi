# Athena Explorer

Pick a Glue partition, build a SELECT, and compare its scan with an earlier query. The worksheet and the **executed** SQL are separate: **SQL changed** means the result still belongs to the statement under **Execution**.

![Sample daily revenue worksheet, partitioned orders table, linked chart and results](preview.webp)

## Try it without AWS

In **Apps → App library**, add Athena Explorer. Review both `shared/apps/Athena Explorer.html` and `shared/athena-explorer/aws.mjs` before opening. The page starts with local synthetic data. It doesn't connect to AWS, run a command, start an agent or save workspace state on open. No worker or service is needed.

1. In the sample, select the June 26 spike on the plot. The matching row is selected in the table. Change the vertical axis to `orders`. Arrow keys move between focused plot points; Enter or Space selects a row. Click a row number for its full values.
2. In **Data catalog** (**Catalog** in a narrow pane), check `channel` and `net_usd`. Choose **Partitions**, find `06-26` and select that date. This builds, but doesn't run, SQL for those two fields in one partition. **Undo replace** swaps the new worksheet and its predecessor.
3. Choose **Run sample** or press ⌘/Ctrl + Enter in the editor. Compare the simulated scan with **Examples → Full scan**, then **History → Largest scans**. Switch the `analysts` workgroup to `sandbox` and try the full scan again to see the cutoff.
4. Select rows and choose **Investigate** to inspect a proposed agent brief. Close it to stay offline. **Start paid agent** is real even in the sample.

The local evaluator handles one sample table, projection, `AS`, comparisons joined by `AND`, count/sum/avg/min/max, grouping, a single sort key and a limit. It isn't Athena: no joins or arbitrary expressions, simplified types, synthetic costs and timings. The sample's scan model counts partitions, not column bytes. Examples, changes, history and page-local agent shortcuts reset on reload. Each visit starts in the sample.

## Connect a host

Use a **trusted private workspace** and a least-privilege AWS role. Install Node.js 26+ and a current AWS CLI v2 on the **host's** PATH. The connector needs macOS or Linux with `/bin/bash`, `/bin/cat` and `/dev/stdin`; native Windows isn't supported. Configure the intended CLI profile or default credential chain and renew SSO outside Apple Pi. The host's CLI configuration, endpoints, credential helpers and environment apply. Don't enter credentials, session tokens or secrets in this app.

1. **Connect AWS** → optional profile, region → **Check identity**. This runs STS `GetCallerIdentity`. Verify the account and ARN before replacing the sample and listing workgroups.
2. Select an enabled workgroup or **Inspect** it by name. Review its engine, scan cutoff and result settings. Choose a Glue database, then a table. Lists read one page at a time; search filters **loaded** tables. Choose the database again to refresh its tables. **Details** shows location, types, comments and partition keys.
3. Choose fields or leave all unchecked for `*`. **Build SELECT** quotes names, qualifies the table and adds `LIMIT 100`. **Partitions** reads registered Glue partitions and accepts a Glue expression such as `year = '2026'` for a string key. Projected partitions may not be registered. Verify generated predicates, especially dates, null sentinels and unusual key types. A changed database doesn't rewrite unqualified names in your SQL.

The helper checks the account via STS before each operation. This isn't an atomic identity pin: the role or host configuration can change between CLI invocations. The page uses the account's regional Glue catalog and starts in `AwsDataCatalog`; **SQL can reference other catalogs and resources**. Restrict the actual role and workgroup, not just the text in the editor.

Typical permissions depend on the actions used:

- Glue `GetDatabases`, `GetTables`, `GetTable`, `GetPartitions` plus the relevant database/table/catalog and Lake Formation grants.
- Athena `ListWorkGroups`, `GetWorkGroup`, `ListQueryExecutions`, `BatchGetQueryExecution`, `GetQueryExecution`, `GetQueryResults`, `StartQueryExecution` and `StopQueryExecution`. Stop and result reads verify execution ID and workgroup first. Reading history can expose other users' SQL.
- Applicable S3 source and result-bucket access, including writing query output even for SELECT, plus KMS, bucket policy, managed results and other resource permissions as needed. A user with direct S3 access may be able to read stored results outside Athena. Enforce appropriate encryption, retention, result isolation and scan limits in AWS.

## Review, run and recover

**Review & run** reloads workgroup settings. It shows the whole statement, even if only part is selected in the editor. Check account, region, database, workgroup, output destination and SQL before approving. Supply an S3 prefix if needed and permitted. **This is not read-only.** SQL can write, execute functions or delete data with the host role's permissions. Review untrusted history, generated statements and agent suggestions just as carefully as pasted SQL. Approval starts one request without result reuse. Monitoring and the first result-page read follow automatically.

There is no reliable pre-run byte estimate here. `LIMIT` does not cap scans. The editable rate starts at **$5 per decimal TB** as an illustration only. The display rounds nonzero scans up to whole MB with a 10 MB floor. This is not billing data: check [Athena pricing](https://aws.amazon.com/athena/pricing/), regional rates, capacity, failed or cancelled work and separate S3, Glue, Lambda, network and other charges. Reads may incur fees too.

The page follows one query, normally waiting three seconds between status reads. **Stop** requests cancellation after confirmation; it does not undo writes, remove partial output or guarantee no charge. Closing the page doesn't stop AWS. Lost status is not completion: resume monitoring or check the Athena console. Reconnect to the same account, region and workgroup, then use **History** to monitor or stop an active query, inspect a failure or read existing results. A result may have expired or require extra permissions. Loading historical SQL does not run it or change the current database.

If submission is unconfirmed, **check History first**. **Review same request** reuses the exact request and client token; approving the retry may submit it for the first time. Starting a fresh run uses a new token and can duplicate work. There is no automatic submission retry. Metadata, SQL, error details and results can remain in host command logs, CLI history, AWS records, result storage and shared workspace history. Disconnect or removal does not erase them or stop independent work.

## Inspect and share deliberately

- Sorting, filtering and plotting are local to one result page. A plot uses current row order, equal horizontal spacing and approximate numeric coordinates. Cell bars compare absolute magnitudes within each column. Open a row number for original values; null and empty strings are distinct. The first result row is treated as an Athena header when all cells match the column labels. Pages are up to 100 service rows including that header. History requests up to 20 executions and metadata lists up to 50 items per read. Very large responses can exceed the helper's 8 MiB output budget; narrow the query or filter.
- Select up to 20 rows, including by clicking points. Selections survive filtering but clear when changing pages. **Snapshot** shows selected rows with source, execution ID and original row numbers as JSON; select text to copy locally. **Preview attachment** uses Apple Pi's confirmation before uploading a copy to the composer. It doesn't send a message.
- **Optimize** uses highlighted worksheet SQL or the whole worksheet. **Ask** in the catalog uses selected columns, or all if none are checked. Execution and failure actions use the recorded statement. **Investigate** uses the exact selected rows, with SQL excluded by default. Choose inclusions before editing the evidence, then remove sensitive values. Briefs are limited to 30 KB.
- **Draft to agent** opens the native picker and prepares an editable composer message. Only you send it. **Start paid agent** immediately launches a model run with the reviewed brief. Instructions request analysis only, no tools, no AWS and no execution; they are not a permissions boundary. The model provider and workspace may receive sensitive data. Follow the agent, requests and conversation in **Agents** on this page or open the full record. If a receipt is missing, check the workspace before retrying. Closing the page doesn't stop agents. No model output is automatically applied or executed.
