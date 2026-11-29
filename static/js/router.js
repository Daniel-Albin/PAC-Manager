// Minimal hash router so the browser Back button works everywhere.
export function current() {
  const path = location.hash.replace(/^#/, "") || "/";
  return path.split("/").filter(Boolean);
}

export function go(path, { replace = false } = {}) {
  const target = `#${path}`;
  if (location.hash === target) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else if (replace) {
    history.replaceState(null, "", target);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    location.hash = target;
  }
}
