import { groupPath, parseGroupPath } from "utils/config/group-path";
import createLogger from "utils/logger";

const logger = createLogger("serviceGroups");

/**
 * Compares services by weight then by name.
 */
export function compareServices(service1, service2) {
  const comp = (service1.weight ?? 0) - (service2.weight ?? 0);
  if (comp !== 0) {
    return comp;
  }
  return String(service1.name).localeCompare(String(service2.name));
}

function newGroup(name) {
  return { name, type: "group", services: [], groups: [] };
}

function copyGroups(groups) {
  return (groups ?? []).map((group) => ({
    ...group,
    services: [...(group.services ?? [])],
    groups: copyGroups(group.groups),
  }));
}

// groups named `name` below the top level, depth first
function nestedGroupsNamed(groups, name, found = []) {
  groups.forEach((group) => {
    group.groups.forEach((child) => {
      if (child.name === name) found.push(child);
    });
    nestedGroupsNamed(group.groups, name, found);
  });
  return found;
}

function childNamed(parent, name) {
  let child = parent.groups.find((group) => group.name === name);
  if (!child) {
    child = newGroup(name);
    parent.groups.push(child);
  }
  return child;
}

// layout entries whose value is an object are groups, as in settings.yaml
function layoutSubgroups(layout) {
  if (!layout || typeof layout !== "object") return [];
  return Object.entries(layout).filter(([, value]) => typeof value === "object");
}

function mergeLayout(groups, layoutEntries, topLevel) {
  layoutEntries.forEach(([name, value]) => {
    let group = groups.find((candidate) => candidate.name === name);
    // a top-level layout key may name a group nested in services.yaml
    if (!group && topLevel) [group] = nestedGroupsNamed(groups, name);
    if (!group) {
      group = newGroup(name);
      groups.push(group);
    }
    mergeLayout(group.groups, layoutSubgroups(value), false);
  });
}

/**
 * Merges configured, layout-only and discovered service groups into one tree.
 *
 * A discovered group lands in the top-level group of its name, else in the one nested group of
 * its name, else in a new top-level group. With `separator`, a discovered group name such as
 * "Docker/Apps" is a path of nested groups instead.
 */
export function mergeServiceGroups({ configured = [], discovered = [], layout, separator } = {}) {
  const tree = copyGroups(configured);
  if (layout) mergeLayout(tree, layoutSubgroups(layout), true);

  // discovered groups come first, then the configured ones, as before
  const order = [];
  const addTopLevel = (group) => {
    if (!order.includes(group)) order.push(group);
  };

  discovered.forEach((source) => {
    (source ?? []).forEach((discoveredGroup) => {
      const names =
        separator && typeof discoveredGroup.name === "string"
          ? discoveredGroup.name
              .split(separator)
              .map((name) => name.trim())
              .filter(Boolean)
          : [discoveredGroup.name];
      if (names.length === 0) return;

      let target;
      if (names.length > 1) {
        target = tree.find((group) => group.name === names[0]);
        if (!target) {
          target = newGroup(names[0]);
          tree.push(target);
        }
        addTopLevel(target);
        names.slice(1).forEach((name) => {
          target = childNamed(target, name);
        });
      } else {
        target = tree.find((group) => group.name === names[0]);
        if (target) {
          addTopLevel(target);
        } else {
          const nested = nestedGroupsNamed(tree, names[0]);
          if (nested.length > 1) {
            logger.warn(
              "Discovered group '%s' matches %d nested groups, using the first: give its full path to choose one",
              names[0],
              nested.length,
            );
          }
          [target] = nested;
          if (!target) {
            target = newGroup(names[0]);
            tree.push(target);
            addTopLevel(target);
          }
        }
      }

      target.services.push(...(discoveredGroup.services ?? []));
    });
  });

  tree.forEach(addTopLevel);
  return order;
}

export function sortServices(groups) {
  groups.forEach((group) => {
    group.services = group.services.filter(Boolean).sort(compareServices);
    sortServices(group.groups);
  });
  return groups;
}

export function pruneEmptyGroups(groups) {
  return groups.filter((group) => {
    group.groups = pruneEmptyGroups(group.groups ?? []);
    return group.services.length > 0 || group.groups.length > 0;
  });
}

// top-level groups in settings.yaml layout order, then the rest in their own order
export function sortByLayout(groups, layout) {
  if (!layout) return groups;
  const keys = Object.keys(layout);
  const inLayout = [];
  const rest = [];
  groups.forEach((group) => {
    const index = keys.indexOf(group.name);
    if (index > -1) inLayout[index] = group;
    else rest.push(group);
  });
  return [...inLayout.filter(Boolean), ...rest];
}

function widgetsOf(service) {
  return [service.widget, ...(Array.isArray(service.widgets) ? service.widgets : [])].filter(
    (widget) => widget && typeof widget === "object",
  );
}

// sets each group's path, and points each widget's service_group at it
export function assignGroupPaths(groups, parents = []) {
  groups.forEach((group) => {
    const names = [...parents, group.name];
    group.path = groupPath(names);
    group.services.forEach((service) => {
      widgetsOf(service).forEach((widget) => {
        widget.service_group = group.path;
      });
    });
    assignGroupPaths(group.groups, names);
  });
  return groups;
}

export function findGroupByPath(groups, path) {
  if (path === undefined || path === null) return null;
  let level = groups;
  let group = null;
  for (const name of parseGroupPath(path)) {
    group = level.find((candidate) => candidate.name === name);
    if (!group) return null;
    level = group.groups ?? [];
  }
  return group;
}
