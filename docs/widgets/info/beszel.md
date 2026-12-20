---
title: Beszel
description: Beszel Information Widget Configuration
---

_(Find the Beszel service widget [here](../services/beszel.md))_

The Beszel widget shows the CPU, memory and disk usage, temperature and uptime of a system monitored by [Beszel](https://github.com/henrygd/beszel), like the [Glances](glances.md) information widget. Beszel agents report once a minute.

`systemId` is the system's name in Beszel, or its record id. For authentication see the [service widget](../services/beszel.md); a regular user with `superuser: false` only needs the system shared with it.

```yaml
- beszel:
    url: http://beszel.host.or.ip
    username: user # email
    password: pass
    version: 2 # 1 for Beszel < 0.9.0
    superuser: false # optional, log in as a regular user
    systemId: nas
    cpu: true # optional, enabled by default, disable by setting to false
    mem: true # optional, enabled by default, disable by setting to false
    disk: / # optional, "/" for the root disk or the name of an extra filesystem, or a list of them
    cputemp: true # optional, true for Beszel's dashboard temperature or the name of a sensor
    maxTemp: 80 # optional, in °C, defaults to 80
    uptime: true # optional, disabled by default
    units: metric # optional, metric or imperial for the temperature
    diskUnits: bytes # optional, bytes (default) or bbytes
    expanded: true # optional, show totals
    label: NAS # optional
    refreshInterval: 30000 # optional, in milliseconds, defaults to 30000
```
