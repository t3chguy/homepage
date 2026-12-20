---
title: Omada Controller
description: Omada Controller Information Widget Configuration
---

_(Find the Omada service widget [here](../services/omada.md))_

You can display the gateway, WAN status and client counts of a site on your Omada Controller.

!!! warning

    Use a local controller account with at least viewer privileges.

The widget shows the gateway's name, uptime and WAN status, with the numbers of wireless and wired clients, on controller versions 4 and later. With version 3 it shows the site name and number of clients.

```yaml
- omada_console:
    url: https://omada.host.or.ip:8043
    username: user
    password: pass
    site: Site Name
```
