import classNames from "classnames";
import { useTranslation } from "next-i18next/pages";
import { useContext } from "react";
import { FaMemory, FaRegClock, FaThermometerHalf } from "react-icons/fa";
import { FiCpu, FiHardDrive } from "react-icons/fi";
import useSWR from "swr";
import { SettingsContext } from "utils/contexts/settings";

import Error from "../widget/error";
import Resource from "../widget/resource";
import Resources from "../widget/resources";
import WidgetLabel from "../widget/widget_label";

// Beszel agents report every minute
const defaultRefreshInterval = 30 * 1000;
const defaultMaxTemp = 80;

function toFahrenheit(celsius) {
  return (celsius * 9) / 5 + 32;
}

function diskNames(disk) {
  if (!disk) return [];
  return Array.isArray(disk) ? disk : [disk];
}

export default function Widget({ options }) {
  const { t } = useTranslation();
  const { settings } = useContext(SettingsContext);
  const diskUnits = options.diskUnits === "bbytes" ? "common.bbytes" : "common.bytes";

  const params = { index: options.index, systemId: options.systemId };
  if (options.version !== undefined) params.version = options.version;
  if (options.superuser !== undefined) params.superuser = options.superuser;

  const { data, error } = useSWR(`/api/widgets/beszel?${new URLSearchParams(params).toString()}`, {
    refreshInterval: Math.max(options.refreshInterval ?? defaultRefreshInterval, 5000),
  });

  if (error || data?.error) {
    return <Error options={options} />;
  }

  if (!data) {
    return (
      <Resources options={options} additionalClassNames="information-widget-beszel">
        {options.cpu !== false && <Resource icon={FiCpu} label={t("glances.wait")} percentage="0" />}
        {options.mem !== false && <Resource icon={FaMemory} label={t("glances.wait")} percentage="0" />}
        {diskNames(options.disk).map((disk) => (
          <Resource key={`disk_${disk}`} icon={FiHardDrive} label={t("glances.wait")} percentage="0" />
        ))}
        {options.cputemp && <Resource icon={FaThermometerHalf} label={t("glances.wait")} percentage="0" />}
        {options.uptime && <Resource icon={FaRegClock} label={t("glances.wait")} percentage="0" />}
        {options.label && <WidgetLabel label={options.label} />}
      </Resources>
    );
  }

  const unit = options.units === "imperial" ? "fahrenheit" : "celsius";
  // cputemp: true is Beszel's dashboard temperature, a string names a sensor
  const celsius = typeof options.cputemp === "string" ? data.temperatures?.[options.cputemp] : data.temperature;
  const maxCelsius = options.maxTemp ?? defaultMaxTemp;
  const temp = unit === "fahrenheit" ? toFahrenheit(celsius) : celsius;
  const maxTemp = unit === "fahrenheit" ? toFahrenheit(maxCelsius) : maxCelsius;

  const disks = diskNames(options.disk)
    .map((name) => [name, data.disks?.[name === "root" ? "/" : name]])
    .filter(([, disk]) => disk);

  const memoryPercent = data.memory?.total ? (data.memory.used / data.memory.total) * 100 : data.memoryPercent;

  return (
    <Resources
      options={options}
      target={settings.target ?? "_blank"}
      additionalClassNames={classNames("information-widget-beszel", { expanded: options.expanded })}
    >
      {options.cpu !== false && data.cpu !== null && (
        <Resource
          icon={FiCpu}
          value={t("common.number", { value: data.cpu, style: "unit", unit: "percent", maximumFractionDigits: 0 })}
          label={t("glances.cpu")}
          expandedValue={data.load ? t("common.number", { value: data.load[2], maximumFractionDigits: 2 }) : ""}
          expandedLabel={t("glances.load")}
          percentage={data.cpu}
          expanded={options.expanded}
        />
      )}
      {options.mem !== false && data.memory && (
        <Resource
          icon={FaMemory}
          value={t("common.bytes", {
            value: data.memory.total - data.memory.used,
            maximumFractionDigits: 1,
            binary: true,
          })}
          label={t("glances.free")}
          expandedValue={t("common.bytes", { value: data.memory.total, maximumFractionDigits: 1, binary: true })}
          expandedLabel={t("glances.total")}
          percentage={memoryPercent}
          expanded={options.expanded}
        />
      )}
      {disks.map(([name, disk]) => (
        <Resource
          key={`disk_${name}`}
          icon={FiHardDrive}
          value={t(diskUnits, { value: disk.total - disk.used })}
          label={t("glances.free")}
          expandedValue={t(diskUnits, { value: disk.total })}
          expandedLabel={t("glances.total")}
          percentage={(disk.used / disk.total) * 100}
          expanded={options.expanded}
        />
      ))}
      {options.cputemp && typeof celsius === "number" && celsius > 0 && (
        <Resource
          icon={FaThermometerHalf}
          value={t("common.number", { value: temp, maximumFractionDigits: 1, style: "unit", unit })}
          label={t("glances.temp")}
          expandedValue={t("common.number", { value: maxTemp, maximumFractionDigits: 1, style: "unit", unit })}
          expandedLabel={t("glances.warn")}
          percentage={Math.round((celsius / maxCelsius) * 100)}
          expanded={options.expanded}
        />
      )}
      {options.uptime && data.uptime !== null && (
        <Resource
          icon={FaRegClock}
          value={t("common.duration", { value: data.uptime })}
          label={t("glances.uptime")}
          percentage={Math.round((new Date().getSeconds() / 60) * 100).toString()}
        />
      )}
      {options.label && <WidgetLabel label={options.label} />}
    </Resources>
  );
}
