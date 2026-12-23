/** The caller supplies a stable ordering ending with a unique ID. */
export async function reportPages<T>(query: {
  range(
    from: number,
    to: number,
  ): PromiseLike<{ data: T[] | null; error: { message: string } | null; count?: number | null }>;
}): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error, count } = await query.range(rows.length, rows.length + 499);
    if (error) throw new Error(error.message);
    if (!data?.length) {
      if (count != null && rows.length < count) throw new Error('Incomplete report. Please retry.');
      return rows;
    }
    rows.push(...data);
    if (count != null ? rows.length >= count : data.length < 500) return rows;
  }
}
