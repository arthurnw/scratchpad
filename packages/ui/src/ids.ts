export function makeShortId(prefix: string, length = 6): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, length)
      : Math.random()
          .toString(36)
          .slice(2, 2 + length);
  return `${prefix}_${rand}`;
}
