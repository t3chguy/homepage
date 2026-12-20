import { httpProxy } from "utils/proxy/http";

function bodyText(data) {
  if (Buffer.isBuffer(data)) return data.toString();
  return typeof data === "string" ? data : JSON.stringify(data);
}

// Komodo's read API: POST {url}/read with { type, params }
export default async function komodoRead(config, type, params = {}) {
  const url = new URL("read", config.url.endsWith("/") ? config.url : `${config.url}/`).toString();

  const [status, , data] = await httpProxy(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": `${config.key}`,
      "X-Api-Secret": `${config.secret}`,
    },
    body: JSON.stringify({ type, params }),
  });

  const text = bodyText(data);

  if (status !== 200) {
    let message = `HTTP ${status}`;
    try {
      const parsed = JSON.parse(text);
      message = parsed?.error?.message ?? parsed?.error ?? message;
    } catch {
      // keep the status message
    }
    throw new Error(`Komodo ${type} failed: ${message}`);
  }

  return JSON.parse(text);
}
