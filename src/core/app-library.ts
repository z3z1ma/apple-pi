// Editorial copy and the exact files we ship. Settings and setup belong to the apps.
export const catalog = {
  "jira-desk": {
    name: "Jira Desk",
    keywords: "Atlassian tickets board duplicates bulk proposals",
    kind: "Issues · Triage",
    purpose: "Search with JQL, sort the queue and give an agent the evidence behind a group of issues.",
    details:
      "Try the sample or read Jira Cloud through an authorized Atlassian MCP connection. Review proposed edits before handing them off. The desk doesn’t write to Jira.",
    file: "Jira Desk.html",
    support: ["jira.mjs"],
    example: "Issue queue and selected ticket",
  },
  "confluence-studio": {
    name: "Confluence Studio",
    keywords: "Atlassian wiki Markdown pages diff publishing",
    kind: "Docs · Editorial",
    purpose: "Explore a space, revise pages and compare your edits before asking an agent to check them.",
    details:
      "Start with the sample. Live pages require Atlassian MCP. Publish a new page or review copy after checking its destination and content. Originals aren’t overwritten.",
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
      "Try the sample repository or read GitHub.com with an authenticated gh CLI. Repository details can appear in workspace history and agent requests.",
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
      "Try the sample or open local .cpuprofile files from Node.js or Chrome. Inspect the flame chart, icicle and call graph. Check paths and source details before sharing.",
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
      "Try the sample or select an authenticated Grafana gcx CLI context. Choose data sources you have permission to query. Logs and traces may contain private data.",
    file: "Grafana Studio.html",
    support: ["gcx.mjs"],
    example: "Grafana signals over a selected time range",
  },
  "incident-command": {
    name: "Incident Command",
    keywords: "on-call outage timeline mitigation handoff response",
    kind: "Response · Collaboration",
    purpose: "Coordinate responders around a timeline, competing hypotheses and the evidence for each decision.",
    details:
      "Practice locally or share a room with other host owners. Names are self-reported. Review the evidence before starting a paid agent. The room doesn’t page people or apply mitigations.",
    file: "Incident Command.html",
    support: [],
    example: "Incident timeline and investigation board",
  },
  "kubernetes-explorer": {
    name: "Kubernetes Explorer",
    keywords: "k8s pods deployments rollouts manifests events",
    kind: "Clusters · Workloads",
    purpose: "Trace a workload to its pods, events and logs. Prepare a diagnosis for an agent.",
    details:
      "Try the sample or choose a kubectl context and namespace. Use a trusted kubeconfig and authentication plugins. Review log excerpts before sharing them.",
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
      "Try the sample or use an authenticated AWS CLI v2 profile. Inventory reads may reveal network details and tags. Optional Cost Explorer requests can incur charges.",
    file: "AWS Explorer.html",
    support: ["inventory.mjs"],
    example: "AWS resources and relationships",
  },
  "athena-explorer": {
    name: "Athena Explorer",
    keywords: "Glue partitions S3 queries cost",
    kind: "AWS · Data lake · SQL",
    purpose: "Explore the Glue catalog, inspect Athena query history and check scan costs alongside results.",
    details:
      "Try the sample or connect with AWS CLI v2 on macOS or Linux. You’ll need access to the workgroup, Glue and S3. Live SQL can change or delete data and incur charges.",
    file: "Athena Explorer.html",
    support: ["aws.mjs"],
    example: "Athena catalog, SQL and query results",
  },
  "database-studio": {
    name: "Database Studio",
    kind: "SQL · Schemas · Drivers",
    keywords: "MSSQL",
    purpose: "Install a driver, browse schemas and ask an agent to improve a query using its execution plan.",
    details:
      "Open a trusted SQLite file or try the sample. With JDK 17+ on macOS or Linux, install JDBC drivers from Maven Central for PostgreSQL, MySQL, MariaDB, SQL Server, Oracle, Amazon Redshift, ClickHouse or Trino. Try DuckDB, H2, HSQLDB or Apache Derby in memory. Use a restricted role: reads can have side effects. Drivers and command history survive removal.",
    file: "Database Studio.html",
    support: ["driver.mjs", "drivers.mjs", "sample.mjs", "Studio.java"],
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
