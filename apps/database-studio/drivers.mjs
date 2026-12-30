import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";

// Only reviewed, pinned Maven Central artifacts. No runtime dependency resolution,
// arbitrary URLs, or executable local driver overrides. Licenses refer to the main
// drivers; see the individual distributions for full terms and bundled notices.
function jar(path, bytes, sha256) {
  return Object.freeze({
    url: `https://repo.maven.apache.org/maven2/${path}`,
    bytes,
    sha256,
    file: path.split("/").at(-1),
  });
}
function driver(id, name, driverClass, license, artifacts) {
  return Object.freeze({
    id,
    name,
    driverClass,
    license,
    java: 17,
    version: artifacts[0].url.split("/").at(-2),
    bytes: artifacts.reduce((sum, a) => sum + a.bytes, 0),
    artifacts: Object.freeze(artifacts),
  });
}
export const catalog = Object.freeze([
  driver("postgres", "PostgreSQL", "org.postgresql.Driver", "BSD-2-Clause · checker-qual: MIT", [
    jar(
      "org/postgresql/postgresql/42.7.15/postgresql-42.7.15.jar",
      1223422,
      "9776fca62dfc84f312d5c1aff9791f6f3cf56d518a8eca4a3a8dca7a95ef8881",
    ),
    jar(
      "org/checkerframework/checker-qual/3.55.1/checker-qual-3.55.1.jar",
      241885,
      "857658c8bdcbff794949a8d9922f88d63ee3751c203c7cd7d21ea97f9e745288",
    ),
  ]),
  driver(
    "mysql",
    "MySQL",
    "com.mysql.cj.jdbc.Driver",
    "GPL-2.0 with Universal FOSS Exception 1.0 · protobuf: BSD-3-Clause",
    [
      jar(
        "com/mysql/mysql-connector-j/26.10.0/mysql-connector-j-26.10.0.jar",
        2618793,
        "cef70caf532833c9ab8f41f74773ce22c08bf503fad215c9c2ee1e9db87e759e",
      ),
      jar(
        "com/google/protobuf/protobuf-java/4.37.1/protobuf-java-4.37.1.jar",
        1827218,
        "fd095d0dfc1823c6278def082433c7d644def7518d81f033f13592b1e3c143b3",
      ),
    ],
  ),
  driver("mariadb", "MariaDB", "org.mariadb.jdbc.Driver", "LGPL-2.1-or-later", [
    jar(
      "org/mariadb/jdbc/mariadb-java-client/4.0.0/mariadb-java-client-4.0.0.jar",
      817345,
      "bb1211dac59ef4c54b7a8ad4755a913d36d2e81b34ca1d4cb9ffa9d5633df01f",
    ),
  ]),
  driver("sqlserver", "SQL Server", "com.microsoft.sqlserver.jdbc.SQLServerDriver", "MIT", [
    jar(
      "com/microsoft/sqlserver/mssql-jdbc/13.6.3.jre11/mssql-jdbc-13.6.3.jre11.jar",
      1585245,
      "68d62bf746aebd53379d85d98dcf52f71c1ea959341f3e649bd15eedd43964a6",
    ),
  ]),
  driver("oracle", "Oracle", "oracle.jdbc.OracleDriver", "Oracle Free Use Terms and Conditions (FUTC)", [
    jar(
      "com/oracle/database/jdbc/ojdbc11/23.26.4.0.0/ojdbc11-23.26.4.0.0.jar",
      8828929,
      "df977e9291499cd4ceee7d577462c285987dd2ad0216637c0865eb98956a9e6e",
    ),
  ]),
  driver("redshift", "Amazon Redshift", "com.amazon.redshift.Driver", "Apache-2.0", [
    jar(
      "com/amazon/redshift/redshift-jdbc42/2.3.1/redshift-jdbc42-2.3.1.jar",
      1159026,
      "ca66f3656ff1960a6fb6dc58cddaa92822c857d5ad499f541b8d42049342d85b",
    ),
    jar(
      "com/fasterxml/jackson/core/jackson-core/2.21.4/jackson-core-2.21.4.jar",
      594183,
      "4b40a06396f239f8de2da57419adde6e94e5edc18a2171d471ea05eeed4e5c2d",
    ),
    jar(
      "com/fasterxml/jackson/core/jackson-databind/2.21.4/jackson-databind-2.21.4.jar",
      1702879,
      "3888e9e69ab66fbacaacc9aea0e9ffbf15368288e4aca468b024dba11c09fbf9",
    ),
    jar(
      "com/fasterxml/jackson/core/jackson-annotations/2.21/jackson-annotations-2.21.jar",
      82104,
      "53ca085f4a150f703f49e1aabd935bd03b43e1ea3d55d135438292af22cef56b",
    ),
  ]),
  driver("clickhouse", "ClickHouse", "com.clickhouse.jdbc.ClickHouseDriver", "Apache-2.0 · SLF4J: MIT", [
    jar(
      "com/clickhouse/clickhouse-jdbc/0.11.3/clickhouse-jdbc-0.11.3-all.jar",
      13767454,
      "23ec70e651d69b6e761a1a3fed2fcff749c99a97c39696087d7ca8177ef2a2a2",
    ),
    jar(
      "org/slf4j/slf4j-api/2.0.19/slf4j-api-2.0.19.jar",
      70246,
      "e91ff6d720609e7a194ffe758c3ed5c84e798617ae07b0a0f6a4fe229741b4bb",
    ),
  ]),
  driver("trino", "Trino", "io.trino.jdbc.TrinoDriver", "Apache-2.0", [
    jar(
      "io/trino/trino-jdbc/484/trino-jdbc-484.jar",
      10586075,
      "46476af2968e6f3234e8b22d7e29c26e6d7213ce88ab546a29c4c318c921cd34",
    ),
  ]),
  driver("duckdb", "DuckDB", "org.duckdb.DuckDBDriver", "MIT", [
    jar(
      "org/duckdb/duckdb_jdbc/2.0.1.0/duckdb_jdbc-2.0.1.0.jar",
      81315067,
      "3f55cea5cac918c8b4f0519be019f2323fffbdc482dfcd5f73f54189ba9ad5ce",
    ),
  ]),
  driver("h2", "H2", "org.h2.Driver", "MPL-2.0 or EPL-1.0", [
    jar(
      "com/h2database/h2/2.6.260/h2-2.6.260.jar",
      2717208,
      "f56d88d44918981255857ae400f0df7f81cc4b085dd93b0aedccd76f76b9dbc7",
    ),
  ]),
  driver("hsqldb", "HSQLDB", "org.hsqldb.jdbc.JDBCDriver", "HSQLDB (BSD)", [
    jar(
      "org/hsqldb/hsqldb/2.7.4/hsqldb-2.7.4.jar",
      1662185,
      "5fab2bb4384ac06b762638c8fa2740c944b8d080e4796c0c6c2af8b90dd4e5ad",
    ),
  ]),
  driver("derby", "Apache Derby", "org.apache.derby.jdbc.EmbeddedDriver", "Apache-2.0", [
    jar(
      "org/apache/derby/derby/10.16.1.1/derby-10.16.1.1.jar",
      3538107,
      "ede804cb04e871d7c52d2414e952ab939f9ef243abb7bd0ce7dbeb6e1e28bd0b",
    ),
    jar(
      "org/apache/derby/derbyshared/10.16.1.1/derbyshared-10.16.1.1.jar",
      88705,
      "27d4be683a45f6c15940167277ce39bb7e26b9f6dc0bc05efbcf813cac5d2b8f",
    ),
    jar(
      "org/apache/derby/derbytools/10.16.1.1/derbytools-10.16.1.1.jar",
      252754,
      "db052f92508e966ee8b0c5c9eca84cb11cbf0b0d78e608dc89340d4bb6c07314",
    ),
  ]),
]);

function lookup(id) {
  const entry = catalog.find((item) => item.id === id);
  if (!entry) throw new Error("Unknown JDBC driver.");
  return entry;
}

async function orMissing(operation) {
  try {
    return await operation;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function safeDirectory(info, mask = 0o077) {
  return info.isDirectory() && info.uid === process.getuid() && !(info.mode & mask);
}

// Check every component below the trusted home, without following links or
// changing permissions on existing directories. Listing never creates a cache.
async function cache(create = false) {
  let path = homedir();
  if (!isAbsolute(path) || path.includes(delimiter) || !process.getuid)
    throw new Error("JDBC requires a POSIX home suitable for a Java classpath.");
  for (const part of [".cache", "apple-pi", "database-studio"]) {
    path = join(path, part);
    if (create)
      await mkdir(path, { mode: 0o700 }).catch((error) => {
        if (error.code !== "EEXIST") throw error;
      });
    const info = await orMissing(lstat(path));
    if (!info) return null;
    if (!safeDirectory(info, part === "database-studio" ? 0o077 : 0o022))
      throw new Error(`Unsafe JDBC cache directory: ${path}`);
  }
  return path;
}

// A new pin set gets a distinct classpath, including across concurrent app versions.
function directory(root, entry) {
  const digest = createHash("sha256")
    .update(entry.artifacts.map((a) => a.sha256).join(""))
    .digest("hex");
  return join(root, `${entry.id}-${digest}`);
}

async function matches(path, artifact) {
  const info = await lstat(path);
  if (
    !info.isFile() ||
    info.uid !== process.getuid() ||
    info.mode & 0o077 ||
    info.nlink !== 1 ||
    info.size !== artifact.bytes
  )
    return false;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const hash = createHash("sha256");
    for await (const chunk of file.createReadStream({ autoClose: false, end: artifact.bytes })) hash.update(chunk);
    return hash.digest("hex") === artifact.sha256;
  } finally {
    await file.close();
  }
}

// Some JAR manifests add sibling files to the classpath. Refuse all extras.
function unexpected(entry, names) {
  return names.some((name) => !entry.artifacts.some((a) => a.file === name));
}
async function inspectInstallation(root, entry) {
  if (!root) return "absent";
  const dir = directory(root, entry);
  const info = await lstat(dir);
  if (!safeDirectory(info)) return "damaged";
  const names = await readdir(dir);
  if (unexpected(entry, names)) return "damaged";
  for (const a of entry.artifacts) {
    if (names.includes(a.file) && !(await matches(join(dir, a.file), a))) return "damaged";
  }
  return names.length === entry.artifacts.length ? "ready" : "partial";
}

async function status(root, entry) {
  // A concurrent remove can detach the entire directory at any point.
  return (await orMissing(inspectInstallation(root, entry))) ?? "absent";
}

async function download(dir, artifact) {
  const response = await fetch(artifact.url, {
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(90000),
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`Maven Central returned HTTP ${response.status} for ${artifact.file}.`);
  }
  const hash = createHash("sha256");
  let bytes = 0;
  async function* checked() {
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > artifact.bytes) throw new Error(`Oversized download: ${artifact.file}.`);
      hash.update(chunk);
      yield chunk;
    }
  }
  await writeFile(join(dir, artifact.file), checked(), { flag: "wx", mode: 0o600 });
  if (bytes !== artifact.bytes || hash.digest("hex") !== artifact.sha256)
    throw new Error(`Integrity check failed: ${artifact.file}.`);
}

async function install(root, entry) {
  const current = await status(root, entry);
  if (current === "ready") return;
  if (current !== "absent") throw new Error(`Remove the ${current} ${entry.name} driver before reinstalling.`);
  const stage = await mkdtemp(join(root, ".install-"));
  try {
    for (const a of entry.artifacts) await download(stage, a);
    await rename(stage, directory(root, entry));
  } catch (error) {
    // A competing install can win the rename. The caller verifies the winner.
    if (error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function remove(root, entry) {
  if (!root) return;
  const dir = directory(root, entry);
  const info = await orMissing(lstat(dir));
  if (!info) return;
  if (!safeDirectory(info)) throw new Error("Refusing to remove an unsafe JDBC directory.");
  const files = await orMissing(readdir(dir, { withFileTypes: true }));
  if (!files) return;
  if (
    files.some((f) => f.isDirectory()) ||
    unexpected(
      entry,
      files.map((f) => f.name),
    )
  )
    throw new Error("Refusing to remove an unsafe JDBC directory or unexpected files.");
  // Detach atomically; never unlink from a concurrently published installation.
  const stage = await mkdtemp(join(root, ".remove-"));
  try {
    if ((await orMissing(rename(dir, stage))) === null) return;
    for (const a of entry.artifacts) await orMissing(unlink(join(stage, a.file)));
  } finally {
    await rmdir(stage);
  }
}

async function report(root, entry) {
  return { ...entry, status: await status(root, entry) };
}

export async function manage(action, id) {
  if (action === "list" && id === undefined) {
    const root = await cache();
    return Promise.all(catalog.map((entry) => report(root, entry)));
  }
  const entry = lookup(id);
  if (!["install", "remove", "verify"].includes(action)) throw new Error("Unknown driver action.");
  const root = await cache(action === "install");
  if (action === "install") await install(root, entry);
  if (action === "remove") await remove(root, entry);
  const result = await report(root, entry);
  if (action === "install" && result.status !== "ready")
    throw new Error(`${entry.name} installation failed verification.`);
  return result;
}

export async function classpath(id) {
  const entry = lookup(id);
  const root = await cache();
  const state = await status(root, entry);
  if (state !== "ready") throw new Error(`${entry.name} driver is ${state}. Check Drivers before connecting.`);
  return entry.artifacts.map((a) => join(directory(root, entry), a.file));
}
