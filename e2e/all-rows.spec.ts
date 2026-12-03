import { test, expect } from "@playwright/test";
import { allRows, PAGE_ROWS } from "@/lib/all-rows";

// A stand-in for a Supabase query over `total` rows that, like the real API,
// hands back at most 1000 per request. `failAt` makes that request fail.
function fakeQuery(total: number, failAt?: number) {
  const ranges: [number, number][] = [];
  const query = () => ({
    range(from: number, to: number) {
      ranges.push([from, to]);
      if (failAt !== undefined && from >= failAt) return Promise.resolve({ data: null, error: { message: "boom" } });
      const end = Math.min(to + 1, total, from + PAGE_ROWS);
      return Promise.resolve({ data: Array.from({ length: Math.max(0, end - from) }, (_, i) => from + i), error: null });
    },
  });
  return { query, ranges };
}

test.describe("reading past the 1000-row limit", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("R1 every row comes back, in order, across pages", async () => {
    const { query, ranges } = fakeQuery(2500);
    const { data, error } = await allRows(query);
    expect(error).toBeNull();
    expect(data).toHaveLength(2500);
    expect(data[0]).toBe(0);
    expect(data[2499]).toBe(2499);
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  test("R2 fewer than 1000 rows take one request; exactly 1000 take a second, empty one", async () => {
    const small = fakeQuery(40);
    expect((await allRows(small.query)).data).toHaveLength(40);
    expect(small.ranges).toHaveLength(1);

    const exact = fakeQuery(1000);
    expect((await allRows(exact.query)).data).toHaveLength(1000);
    expect(exact.ranges).toHaveLength(2);

    const none = fakeQuery(0);
    expect((await allRows(none.query)).data).toEqual([]);
  });

  test("R3 a failed page stops the read and reports the error", async () => {
    const { query, ranges } = fakeQuery(5000, 2000);
    const { data, error } = await allRows(query);
    expect(error).toEqual({ message: "boom" });
    expect(data).toHaveLength(2000);
    expect(ranges).toHaveLength(3);
  });
});
