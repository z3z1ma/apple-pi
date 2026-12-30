// One applePi.run request. Keep service inputs (especially SQL and opaque cursors)
// inside JSON: never shell source, process arguments or CLI parameter-file URLs.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

function field(input, key, pattern, optional = false) {
  const value = input[key];
  if (optional && (value == null || value === "")) return undefined;
  if (typeof value !== "string" || !value.trim() || (pattern && !pattern.test(value))) {
    throw new Error(`Missing or invalid ${key}.`);
  }
  return value;
}

const hostRequirement =
  "Athena Explorer requires a POSIX host with /bin/bash and AWS CLI v2. Windows is not supported.";

function client(input) {
  if (process.platform === "win32") throw new Error(hostRequirement);
  const region = field(input, "region", /^[a-z][a-z0-9-]*-\d+$/);
  const profile = field(input, "profile", /^(?!-|.*:\/\/)[^\p{Cc}]+$/u, true);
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
    // Node's child stdin can be a socket, which Linux cannot reopen via
    // /dev/stdin. Adapt it to a pipe; exec keeps the timeout on aws itself.
    const run = spawnSync(
      "/bin/bash",
      [
        "-p",
        "-c",
        'exec aws "$@" < <(/bin/cat)',
        "athena-explorer",
        service,
        operation,
        ...options,
        "--cli-input-json",
        "file:///dev/stdin",
      ],
      {
        input: JSON.stringify(params),
        encoding: "utf8",
        env,
        timeout: 60000,
        killSignal: "SIGKILL",
        maxBuffer: 16 * 1024 * 1024,
      },
    );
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
    ResultConfiguration: OutputLocation ? { OutputLocation } : undefined,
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

function request(input) {
  const action = field(input, "action");
  const aws = client(input);
  const identity = aws("sts", "get-caller-identity");
  if (action === "connect") return identity;
  if (field(input, "account", /^\d{12}$/) !== identity.Account)
    throw new Error("AWS account changed. Reconnect before continuing.");
  if (action === "workgroups") return aws("athena", "list-work-groups", page(input));
  if (["databases", "tables", "table", "partitions"].includes(action)) return catalog(aws, input);
  const WorkGroup = field(input, "workgroup");
  if (action === "group") return aws("athena", "get-work-group", { WorkGroup });
  if (action === "history") return history(aws, input, WorkGroup);
  if (action === "start") return start(aws, input, WorkGroup);
  if (["status", "stop", "results"].includes(action)) return execution(aws, input, WorkGroup);
  throw new Error("Unknown Athena action.");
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
