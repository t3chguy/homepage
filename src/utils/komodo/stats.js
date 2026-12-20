// Komodo forwards `docker stats` output as display strings, e.g.
// cpu_perc "1.23%", mem_usage "120.5MiB / 1.944GiB", net_io "1.2kB / 3.4MB".
// Memory uses binary units, network decimal ones.

const UNITS = {
  b: 1,
  kb: 1e3,
  mb: 1e6,
  gb: 1e9,
  tb: 1e12,
  pb: 1e15,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
  pib: 1024 ** 5,
};

export function parseSize(value) {
  const match = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec(value ?? "");
  if (!match) return undefined;

  const multiplier = UNITS[(match[2] || "b").toLowerCase()];
  const number = parseFloat(match[1]);
  if (multiplier === undefined || Number.isNaN(number)) return undefined;

  return number * multiplier;
}

export function parsePercent(value) {
  const number = parseFloat(String(value ?? "").replace("%", ""));
  return Number.isNaN(number) ? undefined : number;
}

// same shape as utils/docker/stats: mem and network omitted when not reported
export function parseContainerStats(stats) {
  if (!stats) return { error: "stats unavailable" };

  const cpu = parsePercent(stats.cpu_perc);
  if (cpu === undefined) return { error: "stats unavailable" };

  const result = { cpu };

  const mem = parseSize(stats.mem_usage?.split("/")[0]);
  if (mem !== undefined) result.mem = mem;

  const [rxRaw, txRaw] = stats.net_io?.split("/") ?? [];
  const rx = parseSize(rxRaw);
  const tx = parseSize(txRaw);
  if (rx !== undefined && tx !== undefined) {
    result.rx = rx;
    result.tx = tx;
  }

  return result;
}
