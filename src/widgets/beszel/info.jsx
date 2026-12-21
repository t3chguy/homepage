import Block from "components/services/widget/block";
import Container from "components/services/widget/container";
import { useTranslation } from "next-i18next/pages";

import useWidgetAPI from "utils/proxy/use-widget-api";

const defaultInterval = 60 * 1000;

// a system's uptime, or its status when it isn't up, with its CPU, memory and disk usage
export default function Info({ service }) {
  const { t } = useTranslation();
  const { widget } = service;
  const { refreshInterval = defaultInterval } = widget;

  const { data, error } = useWidgetAPI(widget, "systems", {
    refreshInterval: Math.max(defaultInterval / 4, refreshInterval),
  });

  if (error || data?.error) {
    return <Container service={service} error={error ?? data.error} />;
  }

  const system = data?.items?.find((item) => item.id === widget.systemId || item.name === widget.systemId);

  if (data && !system) {
    return <Container service={service} error={{ message: `System with id ${widget.systemId} not found` }} />;
  }

  if (!system) {
    return (
      <Container service={service}>
        <Block label="beszel.status" />
        <Block label="beszel.cpu" />
        <Block label="beszel.memory" />
        <Block label="beszel.disk" />
      </Container>
    );
  }

  const info = system.info ?? {};
  const isUp = system.status === "up";
  // Beszel keeps the last usage of a system that is down or paused, which says nothing about it now
  const usage = (value) => (isUp && typeof value === "number" ? value : null);
  const percent = (value) => (usage(value) === null ? null : t("common.percent", { value, maximumFractionDigits: 0 }));

  return (
    <Container service={service}>
      {isUp && typeof info.u === "number" ? (
        <Block label="beszel.up" field="beszel.status" value={t("common.duration", { value: info.u })} />
      ) : (
        <Block label="beszel.status" value={t(`beszel.${system.status}`)} />
      )}
      <Block label="beszel.cpu" value={percent(info.cpu)} highlightValue={usage(info.cpu)} />
      <Block label="beszel.memory" value={percent(info.mp)} highlightValue={usage(info.mp)} />
      <Block label="beszel.disk" value={percent(info.dp)} highlightValue={usage(info.dp)} />
    </Container>
  );
}
