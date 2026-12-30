// One request per JVM. The parent selects a pinned driver, supplies secrets on stdin only,
// limits the process lifetime and discards stderr. Never echo driver diagnostics or URLs.
import java.io.*;
import java.math.*;
import java.sql.*;
import java.util.*;
import static java.nio.charset.StandardCharsets.*;

class Studio {
    static final int MAX_TEXT = 10_000, MAX_OUTPUT = 8_000_000, TIMEOUT = 10;
    static final Set<String> TRIALS = Set.of("h2", "hsqldb", "duckdb", "derby");
    final Map<String, String> fields = new HashMap<>();
    final List<Object> params = new ArrayList<>();
    String engine, action, phase = "request";
    int limit;

    static class Invalid extends RuntimeException {
        Invalid(String reason) { super(reason); }
    }

    void read() throws IOException {
        var input = new BufferedReader(new InputStreamReader(System.in, US_ASCII));
        for (String line; (line = input.readLine()) != null;) {
            int tab = line.indexOf('\t');
            String key = line.substring(0, tab);
            String value = new String(Base64.getDecoder().decode(line.substring(tab + 1)), UTF_8);
            if (!key.equals("param")) {
                fields.put(key, value);
                continue;
            }
            String body = value.substring(1);
            params.add(switch (value.charAt(0)) {
                case 'n' -> null;
                case 's' -> body;
                case 'b' -> Boolean.valueOf(body);
                case 'd' -> {
                    var n = new BigDecimal(body);
                    try { yield n.intValueExact(); } catch (ArithmeticException ignored) {}
                    try { yield n.longValueExact(); } catch (ArithmeticException ignored) {}
                    yield n;
                }
                default -> throw new Invalid("Invalid parameter");
            });
        }
        engine = fields.get("engine");
        action = fields.get("action");
        limit = Integer.parseInt(fields.getOrDefault("limit", "250"));
        if (!Set.of(50, 250, 1000).contains(limit) || params.size() > 100 ||
            !Set.of("schema", "query", "plan", "test").contains(action)) throw new Invalid("Invalid JDBC request");
    }

    // JDBC read-only is often only a hint. Guard the input too, without trying to parse
    // every dialect. Send the normalized SQL (comments removed), not the original.
    // A trusted server profile with a restricted role is still required: SELECT can call UDFs.
    static final Set<String> DENIED = words("""
        insert update delete merge upsert into create alter drop truncate rename
        grant revoke execute exec call declare begin commit rollback savepoint transaction set reset
        attach detach copy export import load unload install put get lock unlock vacuum analyze
        pragma checkpoint backup restore dbcc use shutdown kill deny reconfigure waitfor print
        openquery openrowset opendatasource load_file file_read file_write csvread csvwrite read_csv read_parquet read_blob read_text outfile dumpfile pg_read_file pg_read_binary_file
        pg_ls_dir pg_write_file pg_sleep dblink nextval setval pg_advisory_lock get_lock release_lock
        """);
    // Trial engines run in the JVM, not on a remote server. Don't expose arbitrary file,
    // Java, extension, dynamic SQL or table functions, even via quoted names.
    static final Set<String> TRIAL_CALLS = words("""
        as in not exists over partition by on and or where having all any some from join with
        select distinct values union except intersect when then else case filter order group
        count sum avg min max stddev variance median abs round floor ceil ceiling sqrt power mod
        exp ln log greatest least sign nullif coalesce ifnull if cast convert decimal numeric
        varchar char timestamp time date extract year month day hour minute second date_trunc
        dateadd datediff upper lower length char_length octet_length concat substr substring
        trim ltrim rtrim replace left right reverse position repeat rank dense_rank row_number
        lag lead ntile first_value last_value range generate_series
        """);
    static Set<String> words(String s) { return Set.of(s.trim().split("\\s+")); }

    String statement(String raw) {
        if (raw == null || raw.length() > 100_000 || raw.indexOf('\0') >= 0 || raw.indexOf('\\') >= 0)
            throw new Invalid("Use SQL under 100,000 characters without backslash escapes; bind text with ?");
        String s = raw + "\n";
        StringBuilder sql = new StringBuilder();
        String previous = "";
        boolean ended = false;
        int bindings = 0, depth = 0;
        boolean topSelect = false;
        for (int i = 0; i < s.length();) {
            char c = s.charAt(i);
            if (" \t\r\n\f".indexOf(c) >= 0) { sql.append(c); i++; continue; }
            if (s.startsWith("//", i)) throw new Invalid("Use -- for SQL line comments");
            if (s.startsWith("--", i)) {
                while (s.charAt(i) != '\n' && s.charAt(i) != '\r') i++;
                continue;
            }
            if (s.startsWith("/*", i)) {
                int end = s.indexOf("*/", i + 2);
                if (end < 0 || s.substring(i + 2, end).contains("/*") || s.startsWith("/*!", i) ||
                    s.regionMatches(true, i, "/*M!", 0, 4)) throw new Invalid("Unsupported SQL comment");
                sql.append(' ');
                i = end + 2;
                continue;
            }
            if (ended) throw new Invalid("Only one statement is allowed");
            if (c == ';') { ended = true; i++; continue; }
            int start = i++;
            String token = String.valueOf(c);
            if (c == '\'' || c == '"' || c == '`' || (c == '[' && engine.equals("sqlserver"))) {
                if ((c == '`' && !Set.of("mysql", "mariadb").contains(engine)) ||
                    (c == '\'' && (previous.equals("q") || previous.equals("nq"))))
                    throw new Invalid("Unsupported quoting; use standard quotes or ? bindings");
                char close = c == '[' ? ']' : c;
                for (;;) {
                    i = s.indexOf(close, i);
                    if (i < 0) throw new Invalid("Unclosed SQL quote");
                    if (s.charAt(++i) != close) break;
                    i++;
                }
            } else if (c >= '0' && c <= '9') {
                while (s.charAt(i) >= '0' && s.charAt(i) <= '9') i++;
            } else if (Character.isLetter(c) || c == '_') {
                while (i < s.length() && (Character.isLetterOrDigit(s.charAt(i)) || s.charAt(i) == '_')) i++;
                token = s.substring(start, i).toLowerCase(Locale.ROOT);
                int next = i;
                if (token.equals("replace")) while (next < s.length() && Character.isWhitespace(s.charAt(next))) next++;
                if (DENIED.contains(token) || (previous.equals("for") && token.equals("share")) ||
                    (token.equals("replace") && !s.startsWith("(", next)))
                    throw new Invalid("Only read queries are allowed (no writes, INTO or administrative commands)");
                // T-SQL accepts statement batches even without a semicolon.
                if (depth == 0 && token.equals("select")) {
                    if (topSelect && !Set.of("union", "all", "intersect", "except", "distinct").contains(previous))
                        throw new Invalid("Only one SELECT is allowed");
                    topSelect = true;
                }
            } else if (c == '(') {
                depth++;
                if (TRIALS.contains(engine) && !previous.isEmpty() && (Character.isLetter(previous.charAt(0)) ||
                    previous.startsWith("_") || previous.equals("\"") || previous.equals("'")) && !TRIAL_CALLS.contains(previous))
                    throw new Invalid("Function or syntax not available in isolated trials");
            } else if (c == ')') {
                if (--depth < 0) throw new Invalid("Unbalanced parentheses");
            } else if (c == '?') {
                bindings++;
            } else if (".,+-*/%=<>!:|&^~[]".indexOf(c) < 0) {
                throw new Invalid("Unsupported SQL syntax; use standard quotes and positional ? parameters");
            }
            if (previous.isEmpty() && !Set.of("select", "with", "values").contains(token))
                throw new Invalid("Only a single SELECT, WITH or VALUES statement is allowed");
            sql.append(s, start, i);
            previous = token;
        }
        if (previous.isEmpty() || depth != 0) throw new Invalid("Expected a complete query");
        if (bindings != params.size()) throw new Invalid("Expected " + bindings + " parameter(s) for ? placeholders");
        if (!action.equals("plan")) return sql.toString();
        return switch (engine) {
            case "hsqldb" -> "EXPLAIN PLAN FOR " + sql;
            case "postgres", "mysql", "mariadb", "h2", "duckdb", "redshift", "trino", "clickhouse" -> "EXPLAIN " + sql;
            default -> throw new Invalid("Read-only plans are not supported for this driver");
        };
    }

    Connection open() throws SQLException, ClassNotFoundException {
        Class.forName(fields.get("driverClass"));
        DriverManager.setLoginTimeout(TIMEOUT);
        if (!TRIALS.contains(engine)) {
            var properties = new Properties();
            for (String key : List.of("user", "password"))
                if (fields.containsKey(key)) properties.setProperty(key, fields.get(key));
            return DriverManager.getConnection(fields.get("url"), properties);
        }
        String url = switch (engine) {
            case "h2" -> "jdbc:h2:mem:studio";
            case "hsqldb" -> "jdbc:hsqldb:mem:studio";
            case "duckdb" -> "jdbc:duckdb:";
            default -> "jdbc:derby:memory:studio;create=true";
        };
        Connection db = DriverManager.getConnection(url);
        try (Statement seed = db.createStatement()) {
            if (engine.equals("duckdb")) {
                seed.execute("SET threads=2");
                seed.execute("SET memory_limit='128MB'");
                seed.execute("SET temp_directory=''");
                seed.execute("SET autoinstall_known_extensions=false");
                seed.execute("SET autoload_known_extensions=false");
                seed.execute("SET enable_external_access=false");
                seed.execute("SET lock_configuration=true");
            }
            seed.execute("CREATE TABLE routes (id INTEGER PRIMARY KEY, name VARCHAR(32) NOT NULL, mode VARCHAR(12) NOT NULL)");
            seed.execute("CREATE TABLE trips (id INTEGER PRIMARY KEY, route_id INTEGER NOT NULL REFERENCES routes(id), " +
                         "service_date DATE NOT NULL, riders INTEGER NOT NULL, delay_minutes INTEGER NOT NULL)");
            seed.execute("CREATE INDEX trips_route ON trips(route_id, service_date)");
            seed.execute("INSERT INTO routes VALUES (1,'Harbor','Ferry'),(2,'Park','Bus'),(3,'North','Rail')," +
                         "(4,'Crosstown','Bus'),(5,'South','Rail'),(6,'Hill','Tram'),(7,'Market','Tram'),(8,'Lake','Ferry')");
            try (PreparedStatement insert = db.prepareStatement("INSERT INTO trips VALUES (?, ?, ?, ?, ?)")) {
                for (int i = 0; i < 224; i++) {
                    insert.setInt(1, i + 1);
                    insert.setInt(2, i % 8 + 1);
                    insert.setDate(3, java.sql.Date.valueOf(java.time.LocalDate.of(2026, 4, 1).plusDays(i / 8)));
                    insert.setInt(4, 35 + i % 8 * 12 + i * 37 % 51);
                    insert.setInt(5, i * 13 % 19 - 3);
                    insert.addBatch();
                }
                insert.executeBatch();
            }
            if (!engine.equals("h2") && !engine.equals("hsqldb")) return db;
            seed.execute("CREATE USER reader PASSWORD 'trial'");
            seed.execute("GRANT SELECT ON routes TO reader");
            seed.execute("GRANT SELECT ON trips TO reader");
            Connection reader = DriverManager.getConnection(url, "READER", "trial");
            db.close();
            return reader;
        } catch (SQLException failure) {
            db.close();
            throw failure;
        }
    }

    void begin(Connection db) throws SQLException {
        // DuckDB cannot change JDBC readOnly after connecting, but accepts explicit
        // SQL transaction control. Keep JDBC autocommit on for those commands.
        if (engine.equals("duckdb")) {
            try (Statement s = db.createStatement()) { s.execute("BEGIN TRANSACTION READ ONLY"); }
            return;
        }
        db.setReadOnly(true);
        // ClickHouse does not support transactions. Its server role must enforce readonly.
        if (engine.equals("clickhouse")) return;
        db.setAutoCommit(false);
        try (Statement s = db.createStatement()) {
            switch (engine) {
                case "postgres", "oracle" -> s.execute("SET TRANSACTION READ ONLY");
                case "mysql", "mariadb" -> s.execute("START TRANSACTION READ ONLY");
            }
            if (engine.equals("postgres")) {
                s.execute("SET LOCAL statement_timeout = '10s'");
                s.execute("SET LOCAL lock_timeout = '5s'");
            }
        }
    }

    String run() throws Exception {
        read();
        String sql = Set.of("query", "plan").contains(action) ? statement(fields.get("sql")) : null;
        phase = "connection";
        try (Connection db = open()) {
            phase = "read-only session";
            begin(db);
            phase = action;
            try {
                if (action.equals("test")) {
                    // These drivers can defer server authentication until the first request.
                    if (engine.equals("trino") || engine.equals("clickhouse")) {
                        try (Statement probe = db.createStatement(); ResultSet rows = probe.executeQuery("SELECT 1")) {
                            if (!rows.next()) throw new Invalid("Connection probe returned no data");
                        }
                    }
                    return "{\"tables\":[],\"truncated\":false}";
                }
                return sql == null ? schema(db) : query(db, sql);
            } finally {
                if (engine.equals("duckdb")) {
                    try (Statement s = db.createStatement()) { s.execute("ROLLBACK"); }
                } else if (!db.getAutoCommit()) db.rollback();
            }
        }
    }

    // Encode rows incrementally; count UTF-8 bytes after JSON escaping, not input characters.
    static String quote(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 32) b.append("\\u00").append(Character.forDigit(c / 16, 16)).append(Character.forDigit(c % 16, 16));
            else b.append(c);
        }
        return b.append('"').toString();
    }
    static String strings(Collection<String> items) {
        return "[" + String.join(",", items.stream().map(Studio::quote).toList()) + "]";
    }
    static class Page {
        StringBuilder data = new StringBuilder();
        int remaining = MAX_OUTPUT - 1024;
        boolean truncated;
        boolean add(String item) {
            remaining -= item.getBytes(UTF_8).length + 1;
            if (remaining < 0) { truncated = true; return false; }
            if (data.length() > 0) data.append(',');
            data.append(item);
            return true;
        }
    }

    int clipped, blobs, bigints;
    String text(String value) {
        if (value != null && value.length() > MAX_TEXT) {
            clipped++;
            int end = Character.isHighSurrogate(value.charAt(MAX_TEXT - 1)) ? MAX_TEXT - 1 : MAX_TEXT;
            value = value.substring(0, end) + "…";
        }
        return quote(value);
    }
    String cell(ResultSet rows, int col, int type) throws SQLException, IOException {
        switch (type) {
            case Types.BLOB, Types.BINARY, Types.VARBINARY, Types.LONGVARBINARY -> {
                if (engine.equals("duckdb")) {
                    Blob blob = rows.getBlob(col);
                    if (blob == null) return "null";
                    blobs++;
                    return quote("<blob " + blob.length() + " bytes>");
                }
                try (InputStream in = rows.getBinaryStream(col)) {
                    if (in == null) return "null";
                    blobs++;
                    int n = in.readNBytes(65_537).length;
                    return quote(n > 65_536 ? "<blob >65536 bytes>" : "<blob " + n + " bytes>");
                }
            }
            case Types.BOOLEAN, Types.BIT -> {
                boolean b = rows.getBoolean(col);
                return rows.wasNull() ? "null" : String.valueOf(b);
            }
            case Types.TINYINT, Types.SMALLINT, Types.INTEGER, Types.BIGINT, Types.DECIMAL, Types.NUMERIC -> {
                BigDecimal n = rows.getBigDecimal(col);
                if (n == null) return "null";
                if (n.abs().compareTo(BigDecimal.valueOf(9007199254740991L)) > 0) {
                    bigints++;
                    return text(n.toString());
                }
                if (n.scale() > 0 && n.precision() > 15) return text(n.toString());
                return n.toString();
            }
            case Types.DOUBLE, Types.FLOAT, Types.REAL -> {
                double d = rows.getDouble(col);
                if (rows.wasNull()) return "null";
                return Double.isFinite(d) ? String.valueOf(d) : quote(String.valueOf(d));
            }
            case Types.CLOB, Types.NCLOB, Types.LONGVARCHAR, Types.LONGNVARCHAR -> {
                try (Reader r = rows.getCharacterStream(col)) {
                    if (r == null) return "null";
                    char[] chunk = new char[MAX_TEXT + 1];
                    int len = 0, read;
                    while (len < chunk.length && (read = r.read(chunk, len, chunk.length - len)) > 0) len += read;
                    return text(new String(chunk, 0, len));
                }
            }
            default -> { return text(rows.getString(col)); }
        }
    }

    String query(Connection db, String sql) throws SQLException, IOException {
        long start = System.nanoTime();
        Page page = new Page();
        var notes = new ArrayList<String>();
        List<String> columns = new ArrayList<>();
        try (PreparedStatement q = db.prepareStatement(sql)) {
            try { q.setQueryTimeout(TIMEOUT); } catch (SQLFeatureNotSupportedException ignored) {}
            try { q.setMaxRows(limit + 1); } catch (SQLFeatureNotSupportedException ignored) {}
            if (engine.equals("postgres")) q.setFetchSize(64);
            if (engine.equals("hsqldb") && action.equals("plan") && !params.isEmpty()) {
                // EXPLAIN PLAN FOR describes typed placeholders and exposes no JDBC parameters.
                notes.add("HSQLDB shows a generic plan without bound values");
            } else {
                for (int i = 0; i < params.size(); i++) q.setObject(i + 1, params.get(i));
            }
            try (ResultSet rows = q.executeQuery()) {
                ResultSetMetaData md = rows.getMetaData();
                int width = md.getColumnCount();
                if (width > 512) throw new Invalid("Select fewer columns (maximum 512)");
                int[] types = new int[width];
                for (int i = 1; i <= width; i++) {
                    columns.add(md.getColumnLabel(i));
                    types[i - 1] = "HUGEINT".equals(md.getColumnTypeName(i)) ? Types.NUMERIC : md.getColumnType(i);
                }
                page.remaining -= strings(columns).getBytes(UTF_8).length;
                if (page.remaining < 0) throw new Invalid("Column names exceed response size limit");
                for (int count = 0; rows.next(); count++) {
                    if (count == limit) {
                        notes.add("showing the first " + limit + " rows");
                        page.truncated = true;
                        break;
                    }
                    int oldClipped = clipped, oldBlobs = blobs, oldBigints = bigints;
                    var row = new StringJoiner(",", "[", "]");
                    for (int i = 0; i < width; i++) row.add(cell(rows, i + 1, types[i]));
                    if (!page.add(row.toString())) {
                        clipped = oldClipped;
                        blobs = oldBlobs;
                        bigints = oldBigints;
                        notes.add("response size cap reached");
                        break;
                    }
                }
            }
        }
        if (clipped > 0) notes.add(clipped + " text value(s) clipped to 10,000 characters");
        if (blobs > 0) notes.add(blobs + " binary value(s) omitted");
        if (bigints > 0) notes.add(bigints + " large number(s) returned as text");
        double ms = Math.round((System.nanoTime() - start) / 100_000.0) / 10.0;
        return "{\"columns\":" + strings(columns) + ",\"rows\":[" + page.data + "],\"truncated\":" + page.truncated +
               ",\"ms\":" + ms + (notes.isEmpty() ? "" : ",\"note\":" + quote(String.join("; ", notes))) + "}";
    }

    String error(Throwable e) {
        if (e instanceof Invalid) return e.getMessage();
        if (e instanceof UnsupportedClassVersionError) return "This driver requires a newer JDK";
        if (e instanceof LinkageError || e instanceof ClassNotFoundException) return "Check the driver installation and JDK version";
        if (e instanceof SQLTimeoutException) return "JDBC operation exceeded the time limit";
        String state = e instanceof SQLException x ? x.getSQLState() : null;
        String hint = switch (state == null ? "" : state) {
            case "57014" -> "query cancelled or timed out";
            case "23502", "22004" -> "unexpected NULL";
            case "22012" -> "division by zero";
            case "42703", "42S22", "42122", "42X04" -> "unknown column; check spelling and case";
            case "42P01", "42S02", "42102", "42104", "42X05" -> "unknown relation; check schema and case";
            case "42501", "25006" -> "operation not permitted by read-only role";
            case "42601", "42000", "42001", "42X01" -> "check SQL syntax for this engine";
            case "42804", "42P18", "22018" -> "check types; cast parameters explicitly";
            default -> switch (phase) {
                case "connection" -> "check driver, profile, TLS, network and role on the host";
                case "query", "plan" -> "check SQL syntax, object names, parameter types and privileges";
                default -> "check driver and role support";
            };
        };
        String code = state != null && state.matches("[A-Z0-9]{5}") ? " (SQLState " + state + ")" : "";
        return "JDBC " + phase + " failed" + code + ": " + hint;
    }

    public static void main(String[] args) throws IOException {
        PrintStream output = System.out;
        System.setOut(new PrintStream(OutputStream.nullOutputStream()));
        System.setErr(System.out);
        System.setProperty("derby.stream.error.field", "java.lang.System.err");
        Studio studio = new Studio();
        String result;
        try { result = studio.run(); }
        catch (Exception | LinkageError e) { result = "{\"error\":" + quote(studio.error(e)) + "}"; }
        output.write((result + "\n").getBytes(UTF_8));
        output.flush();
    }

    record Table(String catalog, String schema, String name, String kind) {}

    static String pattern(DatabaseMetaData md, String name) throws SQLException {
        if (name == null) return null;
        String escape = md.getSearchStringEscape();
        if (escape == null || escape.isEmpty()) return name;
        return name.replace(escape, escape + escape).replace("_", escape + "_").replace("%", escape + "%");
    }

    String schema(Connection db) throws SQLException {
        var page = new Page();
        long deadline = System.nanoTime() + 8_000_000_000L;
        var tables = new ArrayList<Table>();
        var md = db.getMetaData();
        String catalog = db.getCatalog();
        String owner = engine.equals("oracle") ? db.getSchema() : null;
        try (ResultSet r = md.getTables(catalog, pattern(md, owner), "%",
                new String[]{"TABLE", "BASE TABLE", "VIEW", "MATERIALIZED VIEW", "FOREIGN TABLE", "PARTITIONED TABLE"})) {
            while (r.next()) {
                String schema = r.getString("TABLE_SCHEM");
                if (schema != null && Set.of("information_schema", "pg_catalog", "sys", "system", "sysibm")
                    .contains(schema.toLowerCase(Locale.ROOT))) continue;
                if (tables.size() == 2000) { page.truncated = true; break; }
                String kind = r.getString("TABLE_TYPE").toUpperCase(Locale.ROOT).contains("VIEW") ? "view" : "table";
                tables.add(new Table(r.getString("TABLE_CAT"), schema, r.getString("TABLE_NAME"), kind));
            }
        }
        tables.sort(Comparator.comparing((Table t) -> Objects.toString(t.schema, "")).thenComparing(t -> t.name));
        // JDBC exposes index and key metadata one table at a time. Prefer a partial
        // inventory over letting a slow network consume the whole process deadline.
        for (var t : tables) {
            if (System.nanoTime() - deadline >= 0) { page.truncated = true; break; }
            if (!page.add(describe(md, t, page))) break;
        }
        return "{\"tables\":[" + page.data + "],\"truncated\":" + page.truncated + "}";
    }

    String describe(DatabaseMetaData md, Table t, Page page) throws SQLException {
        var primary = new HashSet<String>();
        var indexes = new LinkedHashMap<String, TreeMap<Integer, String>>();
        var foreign = new LinkedHashMap<String, ForeignKey>();
        // The Trino driver returns a fixed empty set for primary and foreign keys,
        // and has no index support. Avoid those per-table round trips.
        if (t.kind.equals("table") && !engine.equals("trino")) {
            try (ResultSet r = md.getPrimaryKeys(t.catalog, t.schema, t.name)) {
                while (r.next()) primary.add(r.getString("COLUMN_NAME"));
            } catch (SQLFeatureNotSupportedException ignored) {}
            try (ResultSet r = md.getIndexInfo(t.catalog, t.schema, t.name, false, true)) {
                for (int i = 0; r.next(); i++) {
                    if (i == 1000) { page.truncated = true; break; }
                    String name = r.getString("INDEX_NAME");
                    if (name == null) continue;
                    String label = (r.getBoolean("NON_UNIQUE") ? "" : "UNIQUE ") + name;
                    indexes.computeIfAbsent(label, k -> new TreeMap<>()).put(r.getInt("ORDINAL_POSITION"),
                            Objects.toString(r.getString("COLUMN_NAME"), "<expr>"));
                }
            } catch (SQLFeatureNotSupportedException ignored) {}
            try (ResultSet r = md.getImportedKeys(t.catalog, t.schema, t.name)) {
                for (int i = 0; r.next(); i++) {
                    if (i == 1000) { page.truncated = true; break; }
                    String refSchema = r.getString("PKTABLE_SCHEM");
                    String ref = (refSchema == null || refSchema.equals(t.schema) ? "" : refSchema + ".") + r.getString("PKTABLE_NAME");
                    String name = Objects.toString(r.getString("FK_NAME"), "#" + i);
                    var fk = foreign.computeIfAbsent(name, k -> new ForeignKey(ref));
                    int pos = r.getInt("KEY_SEQ");
                    fk.from.put(pos, r.getString("FKCOLUMN_NAME"));
                    fk.to.put(pos, r.getString("PKCOLUMN_NAME"));
                }
            } catch (SQLFeatureNotSupportedException ignored) {}
        }
        var cols = new StringJoiner(",", "[", "]");
        try (ResultSet r = md.getColumns(t.catalog, pattern(md, t.schema), pattern(md, t.name), "%")) {
            for (int i = 0; r.next(); i++) {
                if (i == 2000) { page.truncated = true; break; }
                if (!t.name.equals(r.getString("TABLE_NAME"))) continue;
                String name = r.getString("COLUMN_NAME");
                cols.add("{\"name\":" + quote(name) + ",\"type\":" + quote(Objects.toString(r.getString("TYPE_NAME"), "")) +
                        ",\"pk\":" + primary.contains(name) + ",\"nullable\":" +
                        (r.getInt("NULLABLE") != DatabaseMetaData.columnNoNulls) + "}");
            }
        }
        var labels = new ArrayList<String>();
        indexes.forEach((name, keys) -> labels.add(name + " (" + String.join(", ", keys.values()) + ")"));
        String schema = t.schema == null ? Objects.toString(t.catalog, "") : t.schema;
        return "{\"name\":" + quote(t.name) + ",\"schema\":" + quote(schema) + ",\"kind\":" + quote(t.kind) +
               ",\"columns\":" + cols + ",\"indexes\":" + strings(labels) + ",\"foreignKeys\":" +
               strings(foreign.values().stream().map(ForeignKey::label).toList()) + "}";
    }

    static class ForeignKey {
        final String reference;
        final TreeMap<Integer, String> from = new TreeMap<>(), to = new TreeMap<>();
        ForeignKey(String reference) { this.reference = reference; }
        String label() {
            return "(" + String.join(", ", from.values()) + ") → " + reference + "(" + String.join(", ", to.values()) + ")";
        }
    }
}
