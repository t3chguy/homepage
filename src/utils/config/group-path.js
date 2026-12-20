// A group's path names it and its parent groups, e.g. "Auth/Main", so nested groups of the same
// name stay distinct. A "/" or "%" inside a name is escaped, so a top-level group's path is its name.
// Shared by the server and the browser.

const SEPARATOR = "/";

function encodeSegment(name) {
  return String(name).replace(/%/g, "%25").replace(/\//g, "%2F");
}

function decodeSegment(segment) {
  return segment.replace(/%(25|2F)/gi, (match, code) => (code === "25" ? "%" : "/"));
}

export function groupPath(names) {
  return names.map(encodeSegment).join(SEPARATOR);
}

export function parseGroupPath(path) {
  return String(path).split(SEPARATOR).map(decodeSegment);
}
