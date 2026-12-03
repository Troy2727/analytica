// The Supabase API returns at most 1000 rows per request and says nothing when
// it stops there, so a plain select over a busy site's range comes back short.

export const PAGE_ROWS = 1000;

interface Page<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/**
 * Every row of a query, read 1000 at a time until a short page comes back.
 * `query` must build a fresh request on each call and order it by a unique
 * column (after any other order), so pages neither overlap nor skip rows.
 */
export async function allRows<T>(
  query: () => { range(from: number, to: number): PromiseLike<Page<T>> }
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await query().range(from, from + PAGE_ROWS - 1);
    if (error) return { data: rows, error };
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_ROWS) return { data: rows, error: null };
  }
}
