---
title: Beszel
description: Beszel System Discovery Configuration
---

With `beszel.yaml` filled in, Homepage adds a group with one service for each system in [Beszel](https://github.com/henrygd/beszel). Each shows the [Beszel widget](../widgets/services/beszel.md) for its system and links to the system's page in Beszel. Systems added to Beszel appear on their own, with no list to keep.

```yaml
url: http://beszel:8090
key: token # or username and password, see below
group: Servers # optional, default Servers
metric: info # optional, any metric of the Beszel widget, default info
icon: mdi-server # optional
systems: [nas, pi] # optional, only these systems by name or id, default all
```

Login works as for the Beszel widget: `username` and `password` of a superuser, or of a regular user with `superuser: false`, or a token as `key`. A regular user, such as one with the `readonly` role, sees only the systems shared with it. See [the Beszel widget](../widgets/services/beszel.md) for tokens when password login is disabled.

Homepage lists the systems at most every 30 seconds. The group can be laid out in `settings.yaml` like any other, and with [`nestedGroupSeparator`](settings.md#nested-group-separator) be nested, e.g. `group: Infrastructure/Servers`.
