---
title: Komodo
description: Komodo Configuration
---

[Komodo](https://komo.do/) can stand in for a Docker connection: Homepage reads container status, container stats and `homepage.*` labels through the Komodo API. You don't need to expose a Docker socket or run a socket proxy.

Every Komodo server and swarm is found automatically. Each one's **name** in Komodo works as a `server` value, both in `services.yaml` and in automatic service discovery. A server named the same as an entry in `docker.yaml` uses the `docker.yaml` entry.

The Komodo connection is configured in `komodo.yaml`:

```yaml
url: http://komodo-core:9120
key: "{{HOMEPAGE_VAR_KOMODO_KEY}}"
secret: "{{HOMEPAGE_VAR_KOMODO_SECRET}}"
tags: homepage # optional, only use servers and swarms with these tags
href: https://komodo.example.com # optional, Komodo's web UI for links to containers, default url
```

```yaml
- My App:
    server: my-komodo-server # the name of the server in Komodo
    container: my-app
```

## Permissions

Create a service user for Homepage in Komodo, with an API key, and give it these permissions on the servers and swarms Homepage should see:

- **Read**, to list containers, swarm services and tasks.
- **Inspect**, to read the labels Komodo leaves out of its container list. Without it, Homepage logs a warning and tries again every five minutes.

!!! warning

    For users without **Write** permission, Komodo replaces the value of any of its secrets that appears in a label with the secret's `<NAME>`. Use Homepage's `{{HOMEPAGE_VAR_...}}` or `{{HOMEPAGE_FILE_...}}` substitution for widget keys in labels instead of Komodo secrets.

## Links to Komodo

Clicking a container's status shows its stats, as before, now with a **Komodo** link to the container's page in Komodo, or for a swarm service, the service's page. Links use `href` if your browser reaches Komodo at another address than Homepage does, otherwise `url`.

## Docker Swarm

A Komodo swarm's name works as a `server` for its swarm services, as `swarm: true` does in `docker.yaml`. Put the `homepage.*` labels on the service (`deploy.labels` in a compose file); discovery on a node's server skips swarm task containers.

Add every node of the swarm to Komodo as a server: container health and stats for a service come from the node running its task, which need not be a server linked to the swarm. With `tags`, tag the nodes' servers too.

## Refresh

Komodo collects container stats on its own schedule (Periphery's `container_stats_polling_rate`), so stats refresh at that rate. Labels are read once per container, and again when a swarm service is updated. Homepage reads Komodo in the background from start-up and every minute after, so new containers' labels are usually read before a page asks for them.
