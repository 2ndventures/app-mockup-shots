// Safety checks for web addresses the browser is asked to load.
// The pages we render are untrusted, so the browser must never be allowed to reach
// private or internal addresses (for example other services inside Railway).

import dns from "node:dns/promises";
import net from "node:net";

/** True for addresses that belong to private, local or otherwise internal networks. */
export function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 0 || // "this network"
      a === 10 || // private
      a === 127 || // this computer
      (a === 100 && b >= 64 && b <= 127) || // shared carrier range
      (a === 169 && b === 254) || // link-local, includes cloud metadata services
      (a === 172 && b >= 16 && b <= 31) || // private
      (a === 192 && b === 168) || // private
      a >= 224 // multicast and reserved
    );
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    // An IPv4 address written in IPv6 form, e.g. ::ffff:10.0.0.1
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPrivateAddress(mapped[1]);
    // fc00::/7 is private, fe80::/10 is link-local.
    return /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
  }
  return true; // not a valid address at all
}

// Remember recent answers so one page with many images does not cause many lookups.
const lookupCache = new Map<string, { safe: boolean; expires: number }>();

/** True when the address is a normal public http(s) web address. */
export async function isPublicUrl(rawUrl: string): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;

  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".internal") || host.endsWith(".local")) return false;
  if (net.isIP(host)) return !isPrivateAddress(host);

  const cached = lookupCache.get(host);
  if (cached && cached.expires > Date.now()) return cached.safe;

  let safe = false;
  try {
    const addresses = await dns.lookup(host, { all: true });
    safe = addresses.length > 0 && addresses.every((entry) => !isPrivateAddress(entry.address));
  } catch {
    safe = false; // the name does not exist
  }
  lookupCache.set(host, { safe, expires: Date.now() + 60_000 });
  return safe;
}
