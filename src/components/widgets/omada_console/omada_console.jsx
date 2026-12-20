import { useTranslation } from "next-i18next/pages";
import { BiCheckCircle, BiNetworkChart, BiWifi, BiXCircle } from "react-icons/bi";
import { MdSettingsEthernet } from "react-icons/md";
import { SiTplink } from "react-icons/si";

import Container from "../widget/container";
import Error from "../widget/error";
import PrimaryText from "../widget/primary_text";
import Raw from "../widget/raw";
import WidgetIcon from "../widget/widget_icon";

import useWidgetAPI from "utils/proxy/use-widget-api";

const TEXT_CLASS = "text-theme-800 dark:text-theme-200";

function Count({ icon: Icon, title, value, className }) {
  const { t } = useTranslation();

  return (
    <div className={`flex flex-row ml-3 ${className}`}>
      <Icon className={`${TEXT_CLASS} w-4 h-4 mr-1`} />
      <div className={`${TEXT_CLASS} text-xs flex flex-row justify-between`} title={title}>
        <div className="pr-0.5">{t("common.number", { value, maximumFractionDigits: 0 })}</div>
      </div>
    </div>
  );
}

export default function Widget({ options }) {
  const { t } = useTranslation();

  const widgetOptions = { ...options, service_group: "omada_console", service_name: "omada_console" };
  const { data, error } = useWidgetAPI(widgetOptions, "info", { index: options.index, site: options.site });

  if (error || data?.error) {
    return <Error options={widgetOptions} />;
  }

  if (!data) {
    return (
      <Container options={widgetOptions} additionalClassNames="information-widget-omada-console">
        <PrimaryText>{t("unifi.wait")}</PrimaryText>
        <WidgetIcon icon={SiTplink} />
      </Container>
    );
  }

  // controllers older than v4 only report the counts
  const site = data.site ?? {};
  const name = site.name ?? options.site;
  const hasClientSplit = site.wiredClients != null && site.wirelessClients != null;

  return (
    <Container options={widgetOptions} additionalClassNames="information-widget-omada-console">
      <Raw>
        <div className="flex-none flex flex-row items-center mr-3 py-1.5">
          <div className="flex flex-col">
            <div className="flex flex-row ml-3 mb-0.5">
              <SiTplink className={`${TEXT_CLASS} w-3 h-3 mr-1`} />
              <div className={`${TEXT_CLASS} text-xs font-bold flex flex-row justify-between`}>{name}</div>
            </div>
            <div className="flex flex-row ml-3 text-[10px] justify-between">
              {site.uptime != null && (
                <div className="flex flex-row" title={t("unifi.uptime")}>
                  <div className={`pr-0.5 ${TEXT_CLASS}`}>
                    {t("common.number", { value: site.uptime / 86400, maximumFractionDigits: 1 })}
                  </div>
                  <div className={`pr-1 ${TEXT_CLASS}`}>{t("unifi.days")}</div>
                </div>
              )}
              {site.wan != null && (
                <div className="flex flex-row" title={site.wan ? t("unifi.up") : t("unifi.down")}>
                  <div className={`pr-1 ${TEXT_CLASS}`}>{t("unifi.wan")}</div>
                  {site.wan ? (
                    <BiCheckCircle className={`${TEXT_CLASS} h-4 w-3`} />
                  ) : (
                    <BiXCircle className={`${TEXT_CLASS} h-4 w-3`} />
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-col">
            {hasClientSplit ? (
              <>
                <Count icon={BiWifi} title={t("unifi.wlan_users")} value={site.wirelessClients} className="py-0.5" />
                <Count
                  icon={MdSettingsEthernet}
                  title={t("unifi.lan_users")}
                  value={site.wiredClients}
                  className="pb-0.5"
                />
              </>
            ) : (
              <Count icon={BiNetworkChart} title={t("unifi.users")} value={data.activeUser} className="py-0.5" />
            )}
          </div>
        </div>
      </Raw>
    </Container>
  );
}
