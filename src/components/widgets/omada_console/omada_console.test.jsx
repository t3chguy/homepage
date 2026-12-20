// @vitest-environment jsdom

import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "test-utils/render-with-providers";

const { useWidgetAPI } = vi.hoisted(() => ({ useWidgetAPI: vi.fn() }));

vi.mock("utils/proxy/use-widget-api", () => ({
  default: useWidgetAPI,
}));

vi.mock("react-icons/bi", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    BiWifi: (props) => <svg data-testid="bi-wifi" {...props} />,
    BiNetworkChart: (props) => <svg data-testid="bi-network-chart" {...props} />,
    BiCheckCircle: (props) => <svg data-testid="bi-check-circle" {...props} />,
    BiXCircle: (props) => <svg data-testid="bi-x-circle" {...props} />,
  };
});

import OmadaConsole from "./omada_console";

const counts = { connectedAp: 3, activeUser: 78, alerts: 0, connectedGateways: 1, connectedSwitches: 3 };

describe("components/widgets/omada_console", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requests the info endpoint with the widget index and site", () => {
    useWidgetAPI.mockReturnValue({ data: undefined, error: undefined });

    renderWithProviders(<OmadaConsole options={{ index: 1, site: "Home" }} />, { settings: { target: "_self" } });

    expect(screen.getByText("unifi.wait")).toBeInTheDocument();
    expect(useWidgetAPI).toHaveBeenCalledWith(
      { index: 1, site: "Home", service_group: "omada_console", service_name: "omada_console" },
      "info",
      { index: 1, site: "Home" },
    );
  });

  it("renders an api error state", () => {
    useWidgetAPI.mockReturnValue({ data: { error: { message: "nope" } }, error: undefined });

    renderWithProviders(<OmadaConsole options={{ index: 0, site: "Home" }} />, { settings: { target: "_self" } });

    expect(screen.getByText("widget.api_error")).toBeInTheDocument();
  });

  it("renders the gateway name, uptime, WAN state and client split", () => {
    useWidgetAPI.mockReturnValue({
      data: {
        ...counts,
        site: { name: "Gateway", uptime: 86400 * 2, wan: true, wiredClients: 23, wirelessClients: 55 },
      },
      error: undefined,
    });

    renderWithProviders(<OmadaConsole options={{ index: 0, site: "Home" }} />, { settings: { target: "_self" } });

    expect(screen.getByText("Gateway")).toBeInTheDocument();
    expect(screen.getByTitle("unifi.uptime")).toHaveTextContent("2");
    expect(screen.getByTitle("unifi.up")).toBeInTheDocument();
    expect(screen.getByTestId("bi-check-circle")).toBeInTheDocument();
    expect(screen.getByTitle("unifi.wlan_users")).toHaveTextContent("55");
    expect(screen.getByTitle("unifi.lan_users")).toHaveTextContent("23");
  });

  it("shows the WAN as down", () => {
    useWidgetAPI.mockReturnValue({
      data: { ...counts, site: { name: "Gateway", uptime: null, wan: false, wiredClients: 1, wirelessClients: 2 } },
      error: undefined,
    });

    renderWithProviders(<OmadaConsole options={{ index: 0, site: "Home" }} />, { settings: { target: "_self" } });

    expect(screen.getByTestId("bi-x-circle")).toBeInTheDocument();
    expect(screen.queryByTitle("unifi.uptime")).not.toBeInTheDocument();
  });

  it("falls back to the site name and total clients without site details", () => {
    useWidgetAPI.mockReturnValue({ data: counts, error: undefined });

    renderWithProviders(<OmadaConsole options={{ index: 0, site: "Home" }} />, { settings: { target: "_self" } });

    expect(screen.getByText("Home")).toBeInTheDocument();
    expect(screen.getByTitle("unifi.users")).toHaveTextContent("78");
    expect(screen.queryByTitle("unifi.wan")).not.toBeInTheDocument();
  });
});
