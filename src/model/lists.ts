/**
 * @fileoverview Two questions the parsers ask of a list: the value part of the way up its
 * numbers, and its items grouped by a key.
 * @module src/model/lists
 */

/** The value `share` of the way up the sorted `values`, 0.5 for the median; undefined for none. */
export function quantile(values: readonly number[], share: number): number | undefined {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length * share)];
}

/** Items by their key, the keys in the order first met and each group in the order given. */
export function groupBy<K, T>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
