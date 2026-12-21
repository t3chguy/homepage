// @vitest-environment jsdom

import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "test-utils/render-with-providers";

const { useWidgetAPI } = vi.hoisted(() => ({ useWidgetAPI: vi.fn() }));

vi.mock("utils/proxy/use-widget-api", () => ({ default: useWidgetAPI }));
// charts render their points and labels, so tests can read them
vi.mock("next/dynamic", () => ({
  default: () =>
    function ChartStub({ dataPoints, label }) {
      return <div data-testid="chart" data-points={JSON.stringify(dataPoints)} data-label={label.join(",")} />;
    },
}));

import Component from "./component";
import { parseMetric } from "./metric";

const GIB = 1024 ** 3;

// newest first, as the API returns them
const records = {
  items: [
    {
      created: "3",
      stats: { cpu: 30, mem: [16, 6], b: [300, 3000], t: { cpu_thermal: 52 }, efs: { data: { d: 10, du: 4 } } },
    },
    { created: "2", stats: { cpu: 20, mem: [16, 5], b: [200, 2000], t: {} } },
    { created: "1", stats: { cpu: 10, mem: [16, 4], b: [100, 1000], t: { cpu_thermal: 50 } } },
  ],
};

function render(widget) {
  return renderWithProviders(<Component service={{ widget: { type: "beszel", systemId: "nas", ...widget } }} />, {
    settings: {},
  });
}

function chartPoints() {
  return JSON.parse(screen.getByTestId("chart").dataset.points);
}

describe("widgets/beszel/metric", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useWidgetAPI.mockReturnValue({ data: records, error: undefined });
  });

  it("parses metric kinds and names, keeping colons in names", () => {
    expect(parseMetric("cpu")).toEqual({ kind: "cpu", name: undefined });
    expect(parseMetric("sensor:coretemp:Package id 0")).toEqual({ kind: "sensor", name: "coretemp:Package id 0" });
  });

  it("charts CPU history oldest first from the stats endpoint", () => {
    render({ metric: "cpu", chart: true });

    expect(useWidgetAPI).toHaveBeenCalledWith(expect.objectContaining({ metric: "cpu" }), "stats", {
      refreshInterval: 60000,
    });
    expect(chartPoints()).toEqual([{ value: 10 }, { value: 20 }, { value: 30 }]);
    expect(screen.getByText("30 resources.used")).toBeInTheDocument();
  });

  it("charts memory used with the total beside it", () => {
    render({ metric: "memory", chart: true });

    expect(chartPoints()).toEqual([{ value: 4 }, { value: 5 }, { value: 6 }]);
    expect(screen.getByText("16 resources.total")).toBeInTheDocument();
  });

  it("charts received and sent network traffic", () => {
    render({ metric: "network", chart: true });

    expect(chartPoints()).toEqual([
      { a: 1000, b: 100 },
      { a: 2000, b: 200 },
      { a: 3000, b: 300 },
    ]);
    expect(screen.getByTestId("chart").dataset.label).toBe("docker.rx,docker.tx");
    expect(screen.getByText("3000 docker.rx")).toBeInTheDocument();
    expect(screen.getByText("300 docker.tx")).toBeInTheDocument();
  });

  it("skips records without the sensor", () => {
    render({ metric: "sensor:cpu_thermal", chart: true });
    expect(chartPoints()).toEqual([{ value: 50 }, { value: 52 }]);
  });

  it("shows only the latest value without a chart", () => {
    render({ metric: "fs:data", chart: false });

    expect(screen.queryByTestId("chart")).not.toBeInTheDocument();
    expect(screen.getByText("data")).toBeInTheDocument();
    expect(screen.getByText(`${4 * GIB} resources.used`)).toBeInTheDocument();
  });

  it("shows a placeholder when no record has the metric", () => {
    render({ metric: "gpu:0", chart: true });
    expect(screen.getByText("-")).toBeInTheDocument();
  });

  it("reports an unsupported metric or an API error", () => {
    render({ metric: "process" });
    expect(screen.getByText("widget.api_error")).toBeInTheDocument();

    useWidgetAPI.mockReturnValue({ data: undefined, error: { message: "nope" } });
    render({ metric: "cpu" });
    expect(screen.getAllByText("widget.api_error")).toHaveLength(2);
  });

  it("shows system information from the systems endpoint", () => {
    useWidgetAPI.mockReturnValue({
      data: { items: [{ id: "sys1", name: "nas", status: "up", info: { u: 3600, cpu: 12, mp: 34, dp: 56 } }] },
      error: undefined,
    });

    render({ metric: "info" });

    expect(useWidgetAPI).toHaveBeenCalledWith(expect.objectContaining({ metric: "info" }), "systems", {
      refreshInterval: 60000,
    });
    // the tile already shows the name
    expect(screen.queryByText("nas")).not.toBeInTheDocument();
    expect(screen.getByText("beszel.up")).toBeInTheDocument();
    expect(screen.getByText("3600")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.getByText("34")).toBeInTheDocument();
    expect(screen.getByText("56")).toBeInTheDocument();
  });

  it("shows the status and no stale usage of a system that is not up", () => {
    useWidgetAPI.mockReturnValue({
      data: { items: [{ id: "sys1", name: "nas", status: "paused", info: { u: 3600, cpu: 12, mp: 34, dp: 56 } }] },
      error: undefined,
    });

    render({ metric: "info" });

    expect(screen.getByText("beszel.paused")).toBeInTheDocument();
    expect(screen.queryByText("3600")).not.toBeInTheDocument();
    expect(screen.queryByText("12")).not.toBeInTheDocument();
    expect(screen.getAllByText("-")).toHaveLength(3);
  });

  it("reports an info system that is not found", () => {
    useWidgetAPI.mockReturnValue({ data: { items: [] }, error: undefined });
    render({ metric: "info" });
    expect(screen.getByText(/^System with id .+ not found$/)).toBeInTheDocument();
  });
});
