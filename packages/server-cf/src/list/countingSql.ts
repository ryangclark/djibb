// Kept out of `./sql`: every export there becomes an `EntityStore` method
// (see `./store`), and this is a DO-level helper, not a store operation.

/**
 * Wrap a `SqlStorage` so it counts the rows its write statements actually
 * changed. After every statement that isn't a read it reads SQLite
 * `changes()`, so an UPDATE that matched nothing adds 0. Same primitive as
 * `affectedRows` in `./sql`; a cursor's `rowsWritten` is not used because
 * it also counts index writes (GH #68).
 *
 * Used by the DO's mutator write-contract check (#163): a mutator that
 * changed rows must not report `stale`/`gone`/a refusal.
 */
export function countingSqlStorage(sql: SqlStorage): {
    sql: SqlStorage;
    rowsChanged: () => number;
} {
    let rows = 0;
    const wrapped = new Proxy(sql, {
        get(target, prop) {
            if (prop !== 'exec') {
                const value = Reflect.get(target, prop);
                return typeof value === 'function' ? value.bind(target) : value;
            }
            return (query: string, ...bindings: unknown[]) => {
                const cursor = target.exec(query, ...(bindings as never[]));
                if (!/^\s*(SELECT|PRAGMA|WITH)\b/i.test(query)) {
                    rows += Number(
                        target.exec('SELECT changes() AS n;').one().n
                    );
                }
                return cursor;
            };
        },
    });
    return { sql: wrapped, rowsChanged: () => rows };
}
