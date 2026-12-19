/** Optional ?status= filter value; undefined when absent/empty. */
export function parseStatusQuery(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}
