export const drawerDenominations = [
  ['100', 10000], ['50', 5000], ['20', 2000], ['10', 1000], ['5', 500], ['2', 200], ['1', 100], ['1c', 100], ['.50', 50],
  ['.25', 25], ['.10', 10], ['.05', 5], ['.01', 1],
] as const;

export const drawerTargetCents = 20000;
export const drawerCountPrompt = 'Enter the quantity of each bill and coin counted, for example 100=1 20=4 5=3 1=4 .25=4. Omitted denominations count as zero. Use 100, 50, 20, 10, 5, 2, 1, 1c (dollar coin), .50, .25, .10, .05, or .01.';

export function parseDrawerCount(value: string): number[] | null {
  const counts = new Map<string, number>();
  for (const entry of value.trim().split(/\s+/)) {
    const match = /^(\d+(?:\.\d{2})?|\.\d{2}|1c)=(\d{1,4})$/.exec(entry);
    if (!match) return null;
    const key = match[1].replace(/^0\./, '.');
    if (counts.has(key) || !drawerDenominations.some(([name]) => name === key)) return null;
    counts.set(key, Number(match[2]));
  }
  return drawerDenominations.map(([key]) => counts.get(key) ?? 0);
}

export function drawerCountCents(count: number[]): number {
  return drawerDenominations.reduce((sum, [, cents], index) => sum + (count[index] || 0) * cents, 0);
}
