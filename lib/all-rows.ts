// The Supabase API returns at most 1000 rows per request and says nothing when
// it stops there, so a plain select over a busy site's range comes back short.

export const PAGE_ROWS = 1000;
/** Pages asked for at once after a full first page, so a big read takes a few round trips, not one per page. */
export const PAGES_AT_ONCE = 8;

interface Page<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/**
 * Every row of a query, read 1000 at a time until a short page comes back.
 * The first page goes alone (most reads fit in it); after a full one, the next
 * pages are asked for PAGES_AT_ONCE at a time and used in order.
 * `query` must build a fresh request on each call and order it by a unique
 * column (after any other order), so pages neither overlap nor skip rows.
 */
export async function allRows<T>(
  query: () => { range(from: number, to: number): PromiseLike<Page<T>> }
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let next = 0, count = 1; ; next += count, count = PAGES_AT_ONCE) {
    const pages = await Promise.all(
      Array.from({ length: count }, (_, i) => query().range((next + i) * PAGE_ROWS, (next + i + 1) * PAGE_ROWS - 1))
    );
    for (const { data, error } of pages) {
      if (error) return { data: rows, error };
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE_ROWS) return { data: rows, error: null };
    }
  }
}
