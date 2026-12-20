// @vitest-environment jsdom

import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "test-utils/render-with-providers";

const { useSWR } = vi.hoisted(() => ({ useSWR: vi.fn() }));
vi.mock("swr", () => ({ default: useSWR }));

import Beszel from "./beszel";

const data = {
  name: "nas",
  status: "up",
  uptime: 3600,
  cpu: 12.5,
  load: [0.1, 0.2, 0.3],
  memory: { total: 2048, used: 512 },
  memoryPercent: 25,
  disks: { "/": { total: 200, used: 50 }, data: { total: 1000, used: 900 } },
  temperature: 55,
  temperatures: { cpu_thermal: 61 },
};

const settings = { settings: { target: "_self" } };

describe("components/widgets/beszel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requests the system with the auth options that are not secret", () => {
    useSWR.mockReturnValue({ data: undefined, error: undefined });

    renderWithProviders(
      <Beszel options={{ index: 2, systemId: "nas", version: 2, superuser: false, disk: ["/", "data"] }} />,
      settings,
    );

    expect(useSWR).toHaveBeenCalledWith("/api/widgets/beszel?index=2&systemId=nas&version=2&superuser=false", {
      refreshInterval: 30000,
    });
    // cpu, mem and two disks
    expect(screen.getAllByText("glances.wait")).toHaveLength(4);
  });

  it("renders an error state", () => {
    useSWR.mockReturnValue({ data: { error: "nope" }, error: undefined });

    renderWithProviders(<Beszel options={{ index: 0, systemId: "nas" }} />, settings);

    expect(screen.getByText("widget.api_error")).toBeInTheDocument();
  });

  it("renders cpu, free memory, free disk space, temperature and uptime", () => {
    useSWR.mockReturnValue({ data, error: undefined });

    renderWithProviders(
      <Beszel
        options={{ index: 0, systemId: "nas", disk: ["root", "data", "missing"], cputemp: true, uptime: true }}
      />,
      settings,
    );

    expect(screen.getByText("12.5")).toBeInTheDocument();
    expect(screen.getByText("1536")).toBeInTheDocument(); // free memory
    expect(screen.getByText("150")).toBeInTheDocument(); // free on root
    expect(screen.getByText("100")).toBeInTheDocument(); // free on data
    expect(screen.getByText("55")).toBeInTheDocument();
    expect(screen.getByText("3600")).toBeInTheDocument();
  });

  it("reads a named sensor and converts it for imperial units", () => {
    useSWR.mockReturnValue({ data, error: undefined });

    renderWithProviders(
      <Beszel
        options={{ index: 0, systemId: "nas", cpu: false, mem: false, cputemp: "cpu_thermal", units: "imperial" }}
      />,
      settings,
    );

    expect(screen.getByText(String((61 * 9) / 5 + 32))).toBeInTheDocument();
    expect(screen.queryByText("12.5")).not.toBeInTheDocument();
  });

  it("skips a temperature the system does not report", () => {
    useSWR.mockReturnValue({ data: { ...data, temperature: null }, error: undefined });

    renderWithProviders(
      <Beszel options={{ index: 0, systemId: "nas", cpu: false, mem: false, cputemp: true }} />,
      settings,
    );

    expect(screen.queryByText("glances.temp")).not.toBeInTheDocument();
  });
});
