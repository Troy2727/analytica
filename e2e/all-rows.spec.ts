import { test, expect } from "@playwright/test";
import { allRows, PAGE_ROWS, PAGES_AT_ONCE } from "@/lib/all-rows";

// A stand-in for a Supabase query over `total` rows that, like the real API,
// hands back at most 1000 per request. `failAt` makes that request fail.
// `most` is the largest number of requests that were waiting at the same time.
function fakeQuery(total: number, failAt?: number) {
  const ranges: [number, number][] = [];
  const seen = { waiting: 0, most: 0 };
  const query = () => ({
    range(from: number, to: number) {
      ranges.push([from, to]);
      seen.waiting++;
      seen.most = Math.max(seen.most, seen.waiting);
      const answer =
        failAt !== undefined && from >= failAt
          ? { data: null, error: { message: "boom" } }
          : (() => {
              const end = Math.min(to + 1, total, from + PAGE_ROWS);
              return { data: Array.from({ length: Math.max(0, end - from) }, (_, i) => from + i), error: null };
            })();
      return new Promise<typeof answer>((resolve) => setTimeout(() => (seen.waiting--, resolve(answer)), 1));
    },
  });
  return { query, ranges, seen };
}

const pagesFrom = (first: number, count: number) =>
  Array.from({ length: count }, (_, i): [number, number] => [(first + i) * PAGE_ROWS, (first + i + 1) * PAGE_ROWS - 1]);

test.describe("reading past the 1000-row limit", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("R1 every row comes back, in order, across pages", async () => {
    const { query, ranges } = fakeQuery(2500);
    const { data, error } = await allRows(query);
    expect(error).toBeNull();
    expect(data).toHaveLength(2500);
    expect(data).toEqual(Array.from({ length: 2500 }, (_, i) => i));
    // The first page alone, then the next ones together.
    expect(ranges).toEqual([[0, 999], ...pagesFrom(1, PAGES_AT_ONCE)]);
  });

  test("R2 fewer than 1000 rows take one request; exactly 1000 ask for the next pages too", async () => {
    const small = fakeQuery(40);
    expect((await allRows(small.query)).data).toHaveLength(40);
    expect(small.ranges).toHaveLength(1);

    const exact = fakeQuery(1000);
    expect((await allRows(exact.query)).data).toHaveLength(1000);
    expect(exact.ranges).toHaveLength(1 + PAGES_AT_ONCE);

    const none = fakeQuery(0);
    expect((await allRows(none.query)).data).toEqual([]);
  });

  test("R3 a failed page stops the read and reports the error", async () => {
    const { query } = fakeQuery(5000, 2000);
    const { data, error } = await allRows(query);
    expect(error).toEqual({ message: "boom" });
    expect(data).toEqual(Array.from({ length: 2000 }, (_, i) => i));
  });

  test("R4 a big read asks for the pages together, not one after another", async () => {
    const total = 30_500; // the size of the live demo's Lifetime read
    const { query, ranges, seen } = fakeQuery(total);
    const { data } = await allRows(query);
    expect(data).toHaveLength(total);
    expect(seen.most).toBe(PAGES_AT_ONCE);
    // 31 pages: 1 alone, then 4 rounds of 8 (the last one past the end).
    expect(ranges).toHaveLength(1 + 4 * PAGES_AT_ONCE);
  });
});
