// Synthetic Northline network. One disposable in-memory database per execution.
export function populate(db) {
  db.exec(`
    CREATE TABLE depots (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      district TEXT NOT NULL
    );
    CREATE TABLE routes (
      id INTEGER PRIMARY KEY,
      line TEXT NOT NULL UNIQUE,
      corridor TEXT NOT NULL,
      stops INTEGER NOT NULL,
      km REAL NOT NULL
    );
    CREATE TABLE vehicles (
      id INTEGER PRIMARY KEY,
      depot_id INTEGER NOT NULL REFERENCES depots(id),
      model TEXT NOT NULL,
      in_service TEXT NOT NULL,
      capacity INTEGER NOT NULL
    );
    CREATE TABLE trips (
      id INTEGER PRIMARY KEY,
      route_id INTEGER NOT NULL REFERENCES routes(id),
      vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
      service_date TEXT NOT NULL,
      departure TEXT NOT NULL,
      riders INTEGER NOT NULL,
      delay_min INTEGER NOT NULL
    );
    CREATE INDEX trips_by_route ON trips(route_id, service_date);
    CREATE INDEX trips_by_vehicle ON trips(vehicle_id);
    CREATE TABLE inspections (
      id INTEGER PRIMARY KEY,
      vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
      inspected TEXT NOT NULL,
      finding TEXT,
      cleared TEXT
    );
    CREATE VIEW open_repairs AS
      SELECT vehicle_id, model, name AS depot, inspected, finding
      FROM inspections AS i JOIN vehicles AS v ON i.vehicle_id = v.id
      JOIN depots AS d ON v.depot_id = d.id
      WHERE i.finding IS NOT NULL AND i.cleared IS NULL;

    INSERT INTO depots VALUES (1, 'Harbor', 'South'), (2, 'Fairview', 'West'), (3, 'North Yard', 'North');
    INSERT INTO routes VALUES
      (1, 'Blue', 'Marina — Central', 18, 14.8),
      (2, 'Gold', 'Union — Eastgate', 26, 19.1),
      (3, 'Red', 'Airport — Union', 12, 30.2),
      (4, 'Violet', 'West End — Park', 22, 11.6),
      (5, 'Green', 'Hill — North Pier', 16, 17.4),
      (6, 'Coral', 'Museum — Oak St', 13, 10.9),
      (7, 'Indigo', 'Central — Heights', 19, 15.6),
      (8, 'Teal', 'River — Terminal', 9, 7.8),
      (9, 'Amber', 'Bay — Foothills', 14, 10.3),
      (10, 'Rose', 'Arts District Loop', 11, 6.2),
      (11, 'Olive', 'Pier — Market', 8, 5.3),
      (12, 'Silver', 'Stadium Express', 5, 8.1);
    WITH RECURSIVE fleet(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM fleet WHERE n<96)
    INSERT INTO vehicles SELECT n, n%3+1, CASE n%2 WHEN 0 THEN 'E-12' ELSE 'E-18' END,
      date('2018-01-01','+'||(n*139%2500)||' days'), 92+n%2*36 FROM fleet;
    WITH RECURSIVE checks(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM checks WHERE n<96)
    INSERT INTO inspections SELECT n, n, date('2026-10-01','+'||(n%7)||' days'),
      CASE n%5 WHEN 0 THEN 'Brake wear' WHEN 3 THEN 'Door sensor' END,
      CASE WHEN n%5 IN (0,3) AND n%3<>0 THEN '2026-10-09' END FROM checks;
  `);
  const trip = db.prepare("INSERT INTO trips VALUES (NULL, ?, ?, ?, ?, ?, ?)");
  db.exec("BEGIN");
  // One vehicle per run on each line; weekend demand is lower.
  for (let date = 1; date <= 30; date++) {
    const day = `2026-09-${String(date).padStart(2, "0")}`;
    const demand = [4, 5].includes(date % 7) ? 0.64 : 1;
    for (let route = 1; route <= 12; route++) {
      for (let run = 0; run < 8; run++) {
        const jitter = (date * 13 + run * 7 + route * 3) % 17;
        const riders = Math.round((88 - route * 5 - jitter + (run % 3) * 4) * demand);
        const delay = (jitter * (route + 2) + run) % (4 + (route % 5) * 3);
        trip.run(route, (route - 1) * 8 + run + 1, day, `${String(6 + run * 2).padStart(2, "0")}:15`, riders, delay);
      }
    }
  }
  db.exec("COMMIT");
}
