// Readers for the `stats` of a Beszel system_stats record (agent/system.go Stats), in bytes.
// Older agents report memory and disk in GiB and network in MiB/s; newer ones in bytes.

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

const isRoot = (name) => !name || name === "/" || name === "root";

export function memory(stats) {
  if (!stats) return null;
  if (stats.mem?.[0]) return { total: stats.mem[0], used: stats.mem[1] ?? 0 };
  if (stats.m) return { total: stats.m * GIB, used: (stats.mu ?? 0) * GIB };
  return null;
}

// bytes per second; Beszel leaves out zero traffic
export function network(stats, iface) {
  if (!stats) return null;

  if (iface) {
    const counters = stats.ni?.[iface];
    return counters ? { tx: counters[0] ?? 0, rx: counters[1] ?? 0 } : null;
  }

  if (stats.b) return { tx: stats.b[0] ?? 0, rx: stats.b[1] ?? 0 };
  return { tx: (stats.ns ?? 0) * MIB, rx: (stats.nr ?? 0) * MIB };
}

// "/" or "root" is the root disk, any other name an extra filesystem (efs)
export function filesystem(stats, name) {
  if (!stats) return null;
  const fs = isRoot(name) ? stats : stats.efs?.[name];
  if (!fs?.d) return null;
  return { total: fs.d * GIB, used: (fs.du ?? 0) * GIB };
}

// bytes per second
export function diskIO(stats, name) {
  if (!stats) return null;

  if (!isRoot(name)) {
    const fs = stats.efs?.[name];
    if (!fs) return null;
    return { read: fs.rb ?? (fs.r ?? 0) * MIB, write: fs.wb ?? (fs.w ?? 0) * MIB };
  }

  if (stats.dio) return { read: stats.dio[0] ?? 0, write: stats.dio[1] ?? 0 };
  return { read: (stats.dr ?? 0) * MIB, write: (stats.dw ?? 0) * MIB };
}

// °C
export function temperature(stats, sensor) {
  const value = stats?.t?.[sensor];
  return typeof value === "number" ? value : null;
}

// usage %, by GPU id or name
export function gpuUsage(stats, name) {
  const gpus = stats?.g ?? {};
  const gpu = gpus[name] ?? Object.values(gpus).find((candidate) => candidate?.n === name);
  return typeof gpu?.u === "number" ? gpu.u : null;
}
