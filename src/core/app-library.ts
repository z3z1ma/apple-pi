// Editorial copy and the exact files we ship. Settings and setup belong to the apps.
export const catalog = {
  "jira-desk": {
    name: "Jira Desk",
    keywords: "Atlassian JQL tickets board duplicates bulk proposals",
    kind: "Issues · Triage",
    purpose: "Open your Jira queue, compare reports and prepare changes or an agent brief.",
    details:
      "Choose your Jira Cloud site in App settings. Select a passage for an agent or review proposed changes. No Jira writes.",
    file: "Jira Desk.html",
    support: ["jira.mjs"],
    example: "Issue queue and selected ticket",
  },
  "confluence-studio": {
    name: "Confluence Studio",
    keywords: "Atlassian wiki Markdown pages diff publishing",
    kind: "Docs · Editorial",
    purpose: "Find a page, revise it locally and compare your edits before asking an agent to check them.",
    details:
      "Choose your Confluence site in App settings. Search recent pages, export Markdown or publish a copy where supported.",
    file: "Confluence Studio.html",
    support: ["confluence.mjs"],
    example: "Confluence page and editorial tools",
  },
  "github-workbench": {
    name: "GitHub Workbench",
    keywords: "pull requests PRs workflow runs CI build checks issues code diffs jobs",
    kind: "Code · Actions · Releases",
    purpose: "Follow a failed job back to the commit, inspect its patch and prepare an investigation.",
    details:
      "Choose your gh account and repository in App settings. GitHub.com reads can leave private data in workspace history.",
    file: "GitHub Workbench.html",
    support: ["github.mjs"],
    example: "Repository and build evidence",
  },
  "js-profiler": {
    name: "JS Profiler",
    keywords: "JavaScript CPU flamegraph hot paths bottom-up V8 optimization",
    kind: "JavaScript · Performance",
    purpose:
      "Find expensive calls in a V8 CPU profile. Compare two runs and ask an agent to optimize a specific frame.",
    details:
      "Drop one or two .cpuprofile files from Node.js or Chrome. Inspect the flame chart, icicle and call graph. Check paths before sharing.",
    file: "JS Profiler.html",
    support: [],
    example: "A CPU profile and selected call frame",
  },
  "grafana-studio": {
    name: "Grafana Studio",
    keywords: "Prometheus Loki Tempo PromQL LogQL TraceQL alerts observability",
    kind: "Metrics · Logs · Traces",
    purpose: "Explore a dashboard and give an agent the time range and queries behind a spike.",
    details:
      "Choose a gcx context in App settings. Compare metrics, logs and traces in a selected time range. Query only permitted sources.",
    file: "Grafana Studio.html",
    support: ["gcx.mjs"],
    example: "Grafana signals over a selected time range",
  },
  "incident-command": {
    name: "Incident Command",
    keywords: "on-call outage timeline mitigation handoff response hypotheses Alertmanager PagerDuty CloudWatch",
    kind: "Response · Collaboration",
    purpose: "Paste an alert, assign checks and hand off a timeline with evidence for each decision.",
    details:
      "Keep a room local or share it with the workspace. Check names and redact evidence before sharing. The app doesn’t page people or apply mitigations.",
    file: "Incident Command.html",
    support: [],
    example: "Incident timeline and investigation board",
  },
  "kubernetes-explorer": {
    name: "Kubernetes Explorer",
    keywords: "kubectl k8s pods deployments rollouts manifests events",
    kind: "Clusters · Workloads",
    purpose: "Trace a workload to its pods, events and logs. Prepare a diagnosis for an agent.",
    details:
      "Choose a kubectl context and namespace in App settings. Use a trusted kubeconfig and authentication plugins. Review logs before sharing.",
    file: "Kubernetes Explorer.html",
    support: ["read.mjs"],
    example: "Workload and pod details in a namespace",
  },
  "aws-explorer": {
    name: "AWS Explorer",
    keywords: "EC2 VPC S3 RDS ECS EKS DynamoDB Lambda SQS SNS ElastiCache autoscaling billing",
    kind: "Cloud · Inventory · Cost",
    purpose: "Explore AWS resources, follow relationships across services and investigate ownership or spend.",
    details:
      "Choose an AWS CLI v2 profile and region in App settings. Inventory may reveal network details and tags. Cost Explorer requests can incur charges.",
    file: "AWS Explorer.html",
    support: ["inventory.mjs"],
    example: "AWS resources and relationships",
  },
  "athena-explorer": {
    name: "Athena Explorer",
    keywords: "Glue partitions S3 queries cost",
    kind: "AWS · Data lake · SQL",
    purpose: "Pick a Glue table to build SQL, inspect query history and check scan costs alongside results.",
    details:
      "Choose an AWS CLI v2 profile on macOS or Linux. Check Glue, workgroup and result access. SQL can change or delete data and incur charges.",
    file: "Athena Explorer.html",
    support: ["aws.mjs"],
    example: "Athena catalog, SQL and query results",
  },
  "database-studio": {
    name: "Database Studio",
    kind: "SQL · Schemas · Drivers",
    keywords:
      "JDBC MSSQL PostgreSQL MySQL MariaDB SQL Server Oracle Amazon Redshift ClickHouse Trino DuckDB H2 HSQLDB Apache Derby",
    purpose: "Open a project SQLite file, browse tables and ask an agent to diagnose a failure or explain a plan.",
    details:
      "Open SQLite files directly. For JDBC, install drivers from Maven Central with JDK 17+ on macOS or Linux. Use restricted roles. Drivers and command history survive removal.",
    file: "Database Studio.html",
    support: ["driver.mjs", "drivers.mjs", "Studio.java"],
    example: "SQL editor with schema and results",
  },
  "activity-factory": {
    name: "Activity Factory",
    kind: "Inbox · Agents · Worker",
    purpose: "Triage reviews new activity. Coordinator brings you the questions that need a decision.",
    details:
      "Try the sample, then enable the worker in App settings and start your team. Add local notes or ask an agent to write a collector using COLLECTORS.md. No collectors are bundled. The team uses paid models until you pause it.",
    file: "Activity.html",
    support: ["setup.mjs", "ledger.mjs", "roles.mjs", "collectors.mjs", "COLLECTORS.md"],
    example: "Activity inbox and a handoff to the coordinator",
    stop: "Disable the worker in App settings and stop only Activity-managed agents in the roster. Connected agents keep their other work. For an old service install, move activity-factory out of Triage’s services folder. Check Commands for running work before moving shared/activity-factory/.active aside.",
  },
  "second-opinion": {
    name: "Second opinion",
    kind: "Review · Two agents",
    purpose:
      "Give two independent readers the same brief. Compare their reasoning against the lines they cite before you decide.",
    details:
      "Review the brief before starting two paid agents. Their conversations and workspace history remain after removal. Stop either agent in the agent list.",
    file: "Second opinion.html",
    support: [],
    example: "Two assessments of the same brief",
  },
  "github-reviews": {
    name: "GitHub Reviews",
    kind: "Review · Worker",
    purpose:
      "Find pull requests that need another look. Read diffs and discussion together, then ask an agent for a second pass.",
    details:
      "In App settings, enable the worker to try sample PRs or connect GitHub with gh and Node.js. Read once or sync on your schedule (hourly on weekdays by default). Details can share private code and discussion. Agents you ask to review post findings by default. You can choose comments yourself or ask for a read-only review.",
    file: "Reviews.html",
    support: [],
    example: "Review queue with a changed pull request selected",
    stop: "For old service installs, move shared/services/github-reviews outside services. Check Commands for polling to end before moving shared/github-reviews/.active aside. Review agents run independently.",
  },
  "data-diff": {
    name: "Data diff",
    kind: "Workspace · JSON",
    purpose:
      "Compare workspace revisions or two local snapshots. Match records by key and draft a question with both revisions attached.",
    details:
      "Read saved workspace state on demand. Pasted JSON and local files stay in the page. Only you send drafts.",
    file: "Data diff.html",
    support: [],
    example: "Changes between two versions of a service rollout",
  },
  office: {
    name: "Office",
    kind: "Game · Workspace simulation",
    keywords:
      "office campus 3D Japanese lo-fi agents desks tasks board library chat transcript papers pins sound rain simulation",
    purpose: "Cross the courtyards, visit agents at their desks and carry work between six buildings.",
    details:
      "Requires WebGL 2. Drag to look, WASD to walk, M for the map or / to visit anyone. The bag stays in this window. Pins and saved seating are shared. Messages open as drafts.",
    file: "Office.html",
    support: [],
    example: "Crossing the water garden with a sample roster",
  },
  doom: {
    name: "Doom",
    kind: "Game · First-person shooter",
    keywords: "FPS retro doomgeneric Freedoom Phase 1 WAD",
    purpose:
      "Play the Doom engine with Freedoom: Phase 1. Start in the first level or choose an episode from the menu.",
    details:
      "Game data included. Reads two bundled data files, with no downloads or host commands. Saves last until the page closes.",
    file: "Doom.html",
    support: ["phase1-0.b64", "phase1-1.b64"],
    example: "Freedoom: Phase 1 running in doomgeneric",
  },
  "api-explorer": {
    name: "API Explorer",
    kind: "Developer · Workspace reads",
    purpose: "Find a workspace read, try it with real data and copy the JavaScript into your own app.",
    details:
      "Opens with the five latest decisions. Reads can show private workspace data. Copy JS copies the call and its parameters, not the results. No agents or setup scripts.",
    file: "API Explorer.html",
    support: [],
    example: "A decision history query, its JavaScript and the returned records",
  },
} as const;

// Only public examples from the bundle. Never a capture of an installed app.
export const exampleImage = (id: string) => `/app-examples/${id}.webp`;
