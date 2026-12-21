---
title: Beszel
description: Beszel Widget Configuration
---

Learn more about [Beszel](https://github.com/henrygd/beszel)

The widget has two modes, a single system with detailed info if `systemId` is provided, or an overview of all systems if `systemId` is not provided.

The `systemID` is the `id` field on the collections page of Beszel under the PocketBase admin panel. You can also use the 'nice name' from the Beszel UI.

_(Find the Beszel information widget [here](../info/beszel.md))_

With `version: 2`, the widget logs in as a Beszel superuser by default. To use a regular user instead, such as one with the `readonly` role, set `superuser: false`; the user sees only the systems shared with it. `key` takes a token instead of `username` and `password`: a Beszel API key on hubs that offer them, or, when password login is disabled (`DISABLE_PASSWORD_AUTH`), a token for the user made with PocketBase's _Impersonate_ action. A superuser finds it in the hub's PocketBase dashboard (`/_/`) on the user's record in the `users` collection; give it a long duration, as the token cannot be renewed and stops working when it expires or the user's password changes.

Allowed fields for 'overview' mode: `["systems", "up"]`
Allowed fields for a single system (max 4): `["name", "status", "updated", "cpu", "memory", "disk", "network", "temp", "load", "gpu", "uptime", "services", "updates", "battery", "agent"]`

| Beszel Version | Homepage Widget Version |
| -------------- | ----------------------- |
| < 0.9.0        | 1 (default)             |
| >= 0.9.0       | 2                       |

```yaml
widget:
  type: beszel
  url: http://beszel.host.or.ip
  username: username # email
  password: password
  systemId: systemId # optional
  version: 2 # optional, default is 1
  superuser: false # optional, version 2 only, log in as a regular user
  key: token # optional, a Beszel API key or impersonation token instead of username and password
```

## Metrics

With `metric` set, the widget charts one metric of the system `systemId` from Beszel's one-minute records, like the [Glances](glances.md) widget. Beszel records once a minute, so each point of the chart is one minute.

```yaml
widget:
  type: beszel
  url: http://beszel.host.or.ip
  username: username
  password: password
  version: 2
  systemId: nas
  metric: cpu
  chart: true # optional, defaults to true
  pointsLimit: 15 # optional, minutes of history, defaults to 15
  refreshInterval: 60000 # optional, in milliseconds, defaults to 60000
  chartMin: 0 # optional
  chartMax: 100 # optional
```

| Metric                             | Shows                                                                              |
| ---------------------------------- | ---------------------------------------------------------------------------------- |
| `info`                             | The system's uptime, or its status when not up, and its CPU, memory and disk usage |
| `cpu`                              | CPU usage                                                                          |
| `memory`                           | Memory used, with the total                                                        |
| `fs` or `fs:<name>`                | Space used on the root disk, or on an extra filesystem by its name in Beszel       |
| `disk` or `disk:<name>`            | Read and write rates of the root disk, or of an extra filesystem                   |
| `network` or `network:<interface>` | Received and sent rates of the system, or of one interface                         |
| `sensor:<name>`                    | A temperature sensor, e.g. `sensor:cpu_thermal`                                    |
| `gpu:<id>`                         | Usage of a GPU, by its id or name                                                  |
