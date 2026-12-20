---
title: Omada
description: Omada Widget Configuration
---

_(Find the Omada Controller information widget [here](../info/omada_controller.md))_

The widget supports controller versions 3, 4, 5 and 6.

Allowed fields: `["connectedAp", "activeUser", "alerts", "connectedGateways", "connectedSwitches"]`.

```yaml
widget:
  type: omada
  url: http://omada.host.or.ip:port
  username: username
  password: password
  site: sitename
```
