const MAX = 500;

export function clip(value: unknown, max = MAX): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

export function clipMultiline(value: unknown, max = 1200): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r/g, "").trim().slice(0, max);
}

export function safeHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const href = value.trim();
  if (href.length === 0 || href.length > 500) return null;
  try {
    const url = new URL(href);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function asId(value: unknown): string {
  const id = clip(value, 80);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/.test(id)) return "";
  return id;
}

export function asProgress(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  // Accept both fractions (0..1) and percentages (e.g. 25 or 75).
  const fraction = value > 1 && value <= 100 ? value / 100 : value;
  return Math.max(0, Math.min(1, fraction));
}
