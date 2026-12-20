import { useTranslation } from "next-i18next/pages";
import dynamic from "next/dynamic";
import Block from "widgets/glances/components/block";
import Container from "widgets/glances/components/container";

import { diskIO, filesystem, gpuUsage, memory, network, temperature } from "utils/beszel/stats";
import useWidgetAPI from "utils/proxy/use-widget-api";

const Chart = dynamic(() => import("widgets/glances/components/chart"), { ssr: false });
const ChartDual = dynamic(() => import("widgets/glances/components/chart_dual"), { ssr: false });

// Beszel records stats once a minute
const defaultInterval = 60 * 1000;

export function parseMetric(metric) {
  const separator = metric.indexOf(":");
  if (separator === -1) return { kind: metric, name: undefined };
  return { kind: metric.slice(0, separator), name: metric.slice(separator + 1) };
}

// how each metric reads a stats record: `value` for one series, `a`/`b` for two; `detail` is shown beside it
function definition(kind, name, t) {
  const percent = (value) => t("common.number", { value, style: "unit", unit: "percent", maximumFractionDigits: 0 });
  const bytes = (value) => t("common.bytes", { value, maximumFractionDigits: 1, binary: true });
  const byterate = (value) => t("common.byterate", { value, maximumFractionDigits: 1 });

  switch (kind) {
    case "cpu":
      return { read: (s) => s.cpu ?? null, format: percent, label: t("resources.used") };
    case "memory":
      return {
        read: (s) => memory(s)?.used ?? null,
        detail: (s) => memory(s) && `${bytes(memory(s).total)} ${t("resources.total")}`,
        format: bytes,
        label: t("resources.used"),
      };
    case "fs":
      return {
        read: (s) => filesystem(s, name)?.used ?? null,
        detail: (s) => filesystem(s, name) && `${bytes(filesystem(s, name).total)} ${t("resources.total")}`,
        format: bytes,
        label: t("resources.used"),
      };
    case "sensor":
      return {
        read: (s) => temperature(s, name),
        format: (value) => t("common.number", { value, maximumFractionDigits: 1, style: "unit", unit: "celsius" }),
        label: name,
      };
    case "gpu":
      return { read: (s) => gpuUsage(s, name), format: percent, label: t("resources.used") };
    case "network":
      return {
        dual: true,
        read: (s) => {
          const counters = network(s, name);
          return counters && { a: counters.rx, b: counters.tx };
        },
        format: byterate,
        labels: [t("docker.rx"), t("docker.tx")],
      };
    case "disk":
      return {
        dual: true,
        read: (s) => {
          const io = diskIO(s, name);
          return io && { a: io.read, b: io.write };
        },
        format: byterate,
        labels: [t("glances.read"), t("glances.write")],
      };
    default:
      return null;
  }
}

export default function Metric({ service }) {
  const { t } = useTranslation();
  const { widget } = service;
  const { chart, refreshInterval = defaultInterval } = widget;
  const { kind, name } = parseMetric(widget.metric);
  const metric = definition(kind, name, t);

  const { data, error } = useWidgetAPI(widget, metric ? "stats" : "", {
    refreshInterval: Math.max(defaultInterval / 4, refreshInterval),
  });

  if (!metric) {
    return <Container error={{ message: `Unsupported Beszel metric ${widget.metric}` }} widget={widget} />;
  }

  if (error || data?.error) {
    return <Container error={error ?? data.error} widget={widget} />;
  }

  // newest first from the API, oldest first on the chart
  const records = [...(data?.items ?? [])].reverse();
  const points = records
    .map((record) => {
      const value = record.stats ? metric.read(record.stats) : null;
      if (value === null || value === undefined) return null;
      return metric.dual ? value : { value };
    })
    .filter(Boolean);
  const latest = points.at(-1);
  const latestStats = records.at(-1)?.stats;

  if (!latest) {
    return (
      <Container chart={chart}>
        <Block position="bottom-3 left-3">-</Block>
      </Container>
    );
  }

  if (metric.dual) {
    return (
      <Container chart={chart}>
        {chart && (
          <ChartDual
            chartMin={widget.chartMin}
            chartMax={widget.chartMax}
            dataPoints={points}
            label={metric.labels}
            formatter={metric.format}
          />
        )}

        {name && (
          <Block position={chart ? "-top-6 right-3" : "top-3 right-3"}>
            <div className="text-xs opacity-50">{name}</div>
          </Block>
        )}

        <Block position="bottom-3 left-3">
          <div className="text-xs opacity-75">
            {metric.format(latest.a)} {metric.labels[0]}
          </div>
        </Block>

        <Block position="bottom-3 right-3">
          <div className="text-xs opacity-75">
            {metric.format(latest.b)} {metric.labels[1]}
          </div>
        </Block>
      </Container>
    );
  }

  const detail = metric.detail?.(latestStats);

  return (
    <Container chart={chart}>
      {chart && (
        <Chart
          chartMin={widget.chartMin}
          chartMax={widget.chartMax}
          dataPoints={points}
          label={[metric.label]}
          formatter={metric.format}
        />
      )}

      {(detail || (name && kind !== "sensor")) && (
        <Block position="bottom-3 left-3">
          {name && kind !== "sensor" && <div className="text-xs opacity-50">{name}</div>}
          {detail && <div className="text-xs opacity-50">{detail}</div>}
        </Block>
      )}

      <Block position="bottom-3 right-3">
        <div className="text-xs font-bold opacity-75">
          {metric.format(latest.value)} {metric.label}
        </div>
      </Block>
    </Container>
  );
}
