// One applePi.run request. Keep service inputs (especially SQL and opaque cursors)
// inside JSON, never shell source, process arguments or user-selected CLI file URLs.
import { spawnSync } from "node:child_process";
import { mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

function field(input, key, pattern, optional = false) {
  const value = input[key];
  if (optional && (value == null || value === "")) return undefined;
  if (typeof value !== "string" || !value.trim() || (pattern && !pattern.test(value))) {
    throw new Error(`Missing or invalid ${key}.`);
  }
  return value;
}

const hostRequirement = "Athena Explorer requires macOS or Linux with AWS CLI v2 on the host PATH.";

const regionCode = /^[a-z][a-z0-9-]*-\d+$/;
const profileName = /^(?!-|.*:\/\/)[^\p{Cc}]+$/u;

// Ask CLI v2 for just these local fields. Do not parse credentials or run
// configure list, which may resolve credentials via a provider or IMDS.
function configure(...args) {
  const run = spawnSync("aws", ["configure", ...args, "--no-cli-pager", "--no-cli-auto-prompt"], {
    encoding: "utf8",
    timeout: 10000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (args[0] === "get" && run.status === 1 && !run.stderr.trim()) return "";
  if (run.error || run.status !== 0) throw Error(`AWS CLI configuration: ${failure(run)}`);
  return run.stdout;
}

function client(region, profile) {
  const options = [
    "--region",
    region,
    "--output",
    "json",
    "--no-paginate",
    "--no-cli-pager",
    "--no-cli-auto-prompt",
    "--color",
    "off",
  ];
  if (profile) options.push("--profile", profile);
  return (service, operation, params = {}) => {
    const env = { ...process.env, AWS_CLI_FILE_ENCODING: "UTF-8" };
    if (operation === "start-query-execution" || operation === "stop-query-execution") {
      env.AWS_RETRY_MODE = "standard";
      env.AWS_MAX_ATTEMPTS = "1";
    }
    // CLI v2 may open --cli-input-json twice, so a pipe can yield an empty
    // second read. Give it a re-openable private file, never SQL on argv.
    const args = [service, operation, ...options];
    let run;
    try {
      using dir = Object.keys(params).length ? mkdtempDisposableSync(resolve(tmpdir(), "athena-")) : null;
      if (dir) {
        // The CLI expands environment references in file:// paths.
        if (dir.path.includes("$")) throw Error();
        const path = join(dir.path, "input.json");
        writeFileSync(path, JSON.stringify(params), { flag: "wx", mode: 0o600 });
        args.push("--cli-input-json", `file://${path}`);
      }
      run = spawnSync("aws", args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env,
        timeout: 60000,
        killSignal: "SIGKILL",
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch {
      throw Error("Could not prepare or clean up the AWS request. Check host temporary storage and Athena history.");
    }
    return response(run, operation);
  };
}

// The CLI can echo SQL, profile paths or credential_process output on stderr.
// Only return fixed diagnoses, never the matching text or raw stderr.
const diagnoses = [
  [/config profile .* could not be found/i, "AWS profile not found. Check the host's AWS configuration."],
  [/SSO session|Error loading SSO Token|Token has expired and refresh failed/i, "Renew the host's AWS SSO login."],
  [
    /ExpiredToken|InvalidClientTokenId|UnrecognizedClientException|InvalidSignature|SignatureDoesNotMatch|security token .*invalid/i,
    "Invalid or expired AWS token or signature. Refresh host credentials and check the clock.",
  ],
  [
    /Unable to locate credentials|Partial credentials|retrieving credentials/i,
    "AWS credentials unavailable. Check the host's credential provider.",
  ],
  [
    /AccessDenied|UnauthorizedOperation|not authorized|insufficient Lake Formation permission/i,
    "AccessDenied. Check IAM and resource permissions for this operation.",
  ],
  [
    /TooManyRequests|Throttling|RequestLimitExceeded/i,
    "AWS throttled the request. Wait before making another request.",
  ],
  [/EntityNotFound|ResourceNotFound|NoSuchBucket/i, "Resource not found. Check the selected region and resource."],
  [/output location|output bucket/i, "Check the workgroup result settings, S3 output location and bucket permissions."],
  [
    /InvalidRequestException|InvalidInputException|ValidationException|Parameter validation failed/i,
    "Invalid request. Check the inputs and workgroup configuration.",
  ],
  [
    /could not connect to the endpoint|SSL validation failed|timed out|connection was closed|proxy URL/i,
    "AWS connection failed. Check region, network, proxy and certificates.",
  ],
  [/Unknown options|Unknown parameter|Invalid choice/i, "Check that the host has a recent AWS CLI v2."],
];

function failure({ error, stderr, status }) {
  const tail = stderr?.slice(-8192);
  const code = error?.code;
  if (["ENOENT", "EACCES"].includes(code)) return hostRequirement;
  if (code === "ENOBUFS") return "AWS response too large.";
  if (code === "ETIMEDOUT") return "Timed out. Check Athena history before retrying a query.";
  if (status === 127) return "Install AWS CLI v2 on the host PATH.";
  for (const [pattern, message] of diagnoses) {
    if (pattern.test(tail)) return message;
  }
  return status === null ? "AWS CLI did not complete." : `AWS CLI failed (exit ${status}).`;
}

function response(run, operation) {
  if (run.status !== 0 || run.error) throw new Error(`${operation}: ${failure(run)}`);
  if (!run.stdout.trim() && operation === "stop-query-execution") return {};
  try {
    return JSON.parse(run.stdout);
  } catch {
    throw new Error(`${operation}: expected JSON from AWS CLI v2.`);
  }
}

function page(input, MaxResults = 50) {
  return { MaxResults, NextToken: field(input, "token", null, true) };
}

function catalog(aws, input) {
  const CatalogId = input.account;
  if (input.action === "databases") return aws("glue", "get-databases", { CatalogId, ...page(input) });
  const DatabaseName = field(input, "database");
  if (input.action === "tables") {
    return aws("glue", "get-tables", {
      CatalogId,
      DatabaseName,
      AttributesToGet: ["NAME", "TABLE_TYPE"],
      ...page(input),
    });
  }
  const TableName = field(input, "table");
  if (input.action === "table") return aws("glue", "get-table", { CatalogId, DatabaseName, Name: TableName });
  return aws("glue", "get-partitions", {
    CatalogId,
    DatabaseName,
    TableName,
    ExcludeColumnSchema: true,
    Expression: field(input, "expression", null, true),
    ...page(input),
  });
}

// One bounded catalog read after identity approval. A denied list should
// not prevent browsing the other resource or using an explicitly named group.
function discover(aws, account) {
  const issues = [];
  function read(operation) {
    try {
      return operation();
    } catch (error) {
      issues.push(error.message);
      return undefined;
    }
  }
  const groups = read(() => aws("athena", "list-work-groups", { MaxResults: 50 }));
  const databases = read(() => catalog(aws, { action: "databases", account }));
  const database =
    !databases?.NextToken && databases?.DatabaseList?.length === 1 ? databases.DatabaseList[0].Name : undefined;
  const tables = database ? read(() => catalog(aws, { action: "tables", account, database })) : undefined;
  return { groups, databases, database, tables, issues };
}

function history(aws, input, WorkGroup) {
  const { QueryExecutionIds = [], NextToken } = aws("athena", "list-query-executions", {
    WorkGroup,
    ...page(input, 20),
  });
  if (!QueryExecutionIds.length) return { QueryExecutions: [], UnprocessedQueryExecutionIds: [], NextToken };
  const { QueryExecutions = [], UnprocessedQueryExecutionIds = [] } = aws("athena", "batch-get-query-execution", {
    QueryExecutionIds,
  });
  const byId = new Map();
  for (const query of QueryExecutions) {
    if (query.WorkGroup !== WorkGroup) throw new Error("History does not match the selected workgroup.");
    byId.set(query.QueryExecutionId, query);
  }
  return {
    QueryExecutions: QueryExecutionIds.map((id) => byId.get(id)).filter(Boolean),
    NextToken,
    UnprocessedQueryExecutionIds,
  };
}

function start(aws, input, WorkGroup) {
  const OutputLocation = field(input, "output", /^s3:\/\/[a-z0-9][a-z0-9.-]*(?:\/[^\p{Cc}]*)?$/u, true);
  const QueryString = field(input, "sql");
  if (Buffer.byteLength(QueryString) > 262144) throw new Error("Athena SQL exceeds 262144 UTF-8 bytes.");
  return aws("athena", "start-query-execution", {
    WorkGroup,
    QueryString,
    ClientRequestToken: field(input, "clientToken", /^.{32,128}$/u),
    QueryExecutionContext: { Catalog: "AwsDataCatalog", Database: field(input, "database", null, true) },
    ResultConfiguration: OutputLocation
      ? { OutputLocation, ExpectedBucketOwner: input.ownedBucket === true ? input.account : undefined }
      : undefined,
    ResultReuseConfiguration: { ResultReuseByAgeConfiguration: { Enabled: false } },
  });
}

function execution(aws, input, workgroup) {
  const QueryExecutionId = field(input, "id");
  const status = aws("athena", "get-query-execution", { QueryExecutionId });
  if (status.QueryExecution?.WorkGroup !== workgroup || status.QueryExecution.QueryExecutionId !== QueryExecutionId) {
    throw new Error("Query does not match the selected execution and workgroup.");
  }
  if (input.action === "status") return status;
  if (input.action === "stop") return aws("athena", "stop-query-execution", { QueryExecutionId });
  return aws("athena", "get-query-results", { QueryExecutionId, ...page(input, 100) });
}

function buckets(aws, input) {
  const { Buckets, ContinuationToken } = aws("s3api", "list-buckets", {
    BucketRegion: input.region,
    MaxBuckets: 100,
    ContinuationToken: field(input, "token", null, true),
  });
  return { Buckets: (Buckets || []).map(({ Name }) => ({ Name })), NextToken: ContinuationToken };
}

function accountRequest(aws, input) {
  const { action } = input;
  if (action === "discover") return discover(aws, input.account);
  if (action === "buckets") return buckets(aws, input);
  if (action === "workgroups") return aws("athena", "list-work-groups", page(input));
  if (["databases", "tables", "table", "partitions"].includes(action)) return catalog(aws, input);
  const WorkGroup = field(input, "workgroup");
  if (action === "group") return aws("athena", "get-work-group", { WorkGroup });
  if (action === "history") return history(aws, input, WorkGroup);
  if (action === "start") return start(aws, input, WorkGroup);
  if (["status", "stop", "results"].includes(action)) return execution(aws, input, WorkGroup);
  throw new Error("Unknown Athena action.");
}

function configuredRegion(profile) {
  const configured = configure("get", "region", ...(profile ? ["--profile", profile] : [])).trim();
  const region = configured || process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
  return region && regionCode.test(region) ? region : undefined;
}

// Bind the role, not the transient session name used when assuming it.
function principal(aws) {
  const { Account, Arn } = aws("sts", "get-caller-identity");
  if (!/^\d{12}$/.test(Account) || !Arn?.includes(`:${Account}:`)) throw Error("Incomplete STS identity.");
  return { Account, Arn: Arn.replace(/(:assumed-role\/[^/]+)\/[^/]+$/, "$1") };
}

function request(input) {
  const action = field(input, "action");
  if (process.platform === "win32") throw Error(hostRequirement);
  if (action === "profiles") {
    const profiles = configure("list-profiles")
      .split(/\r?\n/)
      .filter((p) => p.trim() && profileName.test(p));
    return { profiles };
  }
  const profile = field(input, "profile", profileName, true);
  if (action === "region") return { region: configuredRegion(profile) };
  const region = field(input, "region", regionCode);
  const aws = client(region, profile);
  const identity = principal(aws);
  if (action === "connect") return identity;
  if (field(input, "account", /^\d{12}$/) !== identity.Account || field(input, "principal") !== identity.Arn)
    throw new Error("AWS identity changed. Check identity in app settings.");
  return accountRequest(aws, input);
}

try {
  const value = request(JSON.parse(readFileSync(0, "utf8")));
  const output = JSON.stringify({ value });
  if (Buffer.byteLength(output) > 8 * 1024 * 1024)
    throw new Error("AWS response exceeds 8 MiB. Narrow your query or filter.");
  process.stdout.write(output);
} catch (error) {
  process.stdout.write(
    JSON.stringify({ error: error instanceof SyntaxError ? "Invalid request JSON." : error.message }),
  );
}
