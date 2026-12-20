import { useTranslation } from "next-i18next/pages";
import Block from "widgets/glances/components/block";
import Container from "widgets/glances/components/container";

import useWidgetAPI from "utils/proxy/use-widget-api";

const defaultInterval = 60 * 1000;

function Usage({ label, value }) {
  const { t } = useTranslation();
  if (typeof value !== "number") return null;

  return (
    <div className="text-xs flex place-content-between gap-2">
      <div className="opacity-50">{label}</div>
      <div className="opacity-75">
        {t("common.number", { value, style: "unit", unit: "percent", maximumFractionDigits: 0 })}
      </div>
    </div>
  );
}

// the system's name, status and uptime with its CPU, memory and disk usage
export default function Info({ service }) {
  const { t } = useTranslation();
  const { widget } = service;
  const { refreshInterval = defaultInterval } = widget;

  const { data, error } = useWidgetAPI(widget, "systems", {
    refreshInterval: Math.max(defaultInterval / 4, refreshInterval),
  });

  if (error || data?.error) {
    return <Container error={error ?? data.error} widget={widget} />;
  }

  const system = data?.items?.find((item) => item.id === widget.systemId || item.name === widget.systemId);

  if (data && !system) {
    return <Container error={{ message: `System with id ${widget.systemId} not found` }} widget={widget} />;
  }

  if (!system) {
    return (
      <Container chart={false}>
        <Block position="bottom-3 left-3">-</Block>
      </Container>
    );
  }

  const { info = {} } = system;

  return (
    <Container chart={false}>
      <Block position="top-3 left-3">
        <div className="text-xs font-bold opacity-75">{system.name}</div>
        <div className="text-xs opacity-50">
          {t(`beszel.${system.status}`)}
          {typeof info.u === "number" && ` · ${t("common.duration", { value: info.u })}`}
        </div>
      </Block>

      <Block position="top-3 right-3">
        <Usage label={t("beszel.cpu")} value={info.cpu} />
        <Usage label={t("beszel.memory")} value={info.mp} />
        <Usage label={t("beszel.disk")} value={info.dp} />
      </Block>
    </Container>
  );
}
