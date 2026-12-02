import * as dns from "dns";
import * as net from "net";

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export interface SafeUrlResult {
  parsedUrl: URL;
  dnsResolved: boolean;
  validatedIp: string | null;
  family: 4 | 6 | null;
  dnsErrorCode?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
]);

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map(Number);
  return (
    ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
  );
}

function inCidr4(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const baseInt = ipv4ToInt(baseIp);
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function isPrivateIpv4(ip: string): boolean {
  if (!net.isIPv4(ip)) return true;
  const ipInt = ipv4ToInt(ip);
  return (
    inCidr4(ipInt, "0.0.0.0", 8) ||       // Current network / unspecified
    inCidr4(ipInt, "10.0.0.0", 8) ||      // Private RFC 1918
    inCidr4(ipInt, "100.64.0.0", 10) ||   // Shared / CGNAT RFC 6598
    inCidr4(ipInt, "127.0.0.0", 8) ||     // Loopback
    inCidr4(ipInt, "169.254.0.0", 16) ||  // Link-local & Cloud Metadata
    inCidr4(ipInt, "172.16.0.0", 12) ||   // Private RFC 1918
    inCidr4(ipInt, "192.0.0.0", 24) ||    // IETF Protocol Assignments
    inCidr4(ipInt, "192.0.2.0", 24) ||    // TEST-NET-1
    inCidr4(ipInt, "192.168.0.0", 16) ||  // Private RFC 1918
    inCidr4(ipInt, "198.18.0.0", 15) ||   // Benchmarking
    inCidr4(ipInt, "198.51.100.0", 24) || // TEST-NET-2
    inCidr4(ipInt, "203.0.113.0", 24) ||  // TEST-NET-3
    inCidr4(ipInt, "224.0.0.0", 4) ||     // Multicast
    inCidr4(ipInt, "240.0.0.0", 4)        // Reserved / Broadcast
  );
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local, multicast, or reserved range.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const cleanIp = ip.split("%")[0].toLowerCase();

  if (net.isIPv4(cleanIp)) {
    return isPrivateIpv4(cleanIp);
  }

  if (!net.isIPv6(cleanIp)) {
    return true;
  }

  // Unspecified (::) or Loopback (::1)
  if (cleanIp === "::" || cleanIp === "::1" || cleanIp === "0:0:0:0:0:0:0:1" || cleanIp === "0:0:0:0:0:0:0:0") {
    return true;
  }

  // IPv4-mapped IPv6 in dotted form: ::ffff:127.0.0.1
  if (cleanIp.startsWith("::ffff:")) {
    const mapped = cleanIp.slice("::ffff:".length);
    if (net.isIPv4(mapped)) {
      return isPrivateIpv4(mapped);
    }
    // Hex form ::ffff:7f00:0001
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateIpv4(ipv4);
    }
  }

  // 6to4 / Teredo / ULA / Link-local / Multicast
  const firstSegment = parseInt(cleanIp.split(":")[0] || "0", 16);
  if (
    (firstSegment & 0xfe00) === 0xfc00 || // fc00::/7 Unique Local
    (firstSegment & 0xffc0) === 0xfe80 || // fe80::/10 Link-Local
    (firstSegment & 0xff00) === 0xff00    // ff00::/8 Multicast
  ) {
    return true;
  }

  return false;
}

/**
 * Validates that a URL uses HTTP/HTTPS and resolves exclusively to public,
 * non-reserved IP addresses to prevent SSRF attacks.
 */
export async function assertSafeUrl(targetUrl: string): Promise<SafeUrlResult> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    throw new UnsafeUrlError("Format URL tidak valid.");
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new UnsafeUrlError("Hanya protokol HTTP dan HTTPS yang diizinkan.");
  }

  const rawHost = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !rawHost ||
    BLOCKED_HOSTNAMES.has(rawHost) ||
    rawHost.endsWith(".localhost") ||
    rawHost.endsWith(".local") ||
    rawHost.endsWith(".internal")
  ) {
    throw new UnsafeUrlError("Akses ke host lokal atau internal ditolak.");
  }

  // Direct IP literal
  if (net.isIP(rawHost)) {
    if (isPrivateOrReservedIp(rawHost)) {
      throw new UnsafeUrlError("Akses ke alamat IP privat atau reserved ditolak.");
    }
    return {
      parsedUrl,
      dnsResolved: true,
      validatedIp: rawHost,
      family: net.isIPv4(rawHost) ? 4 : 6,
    };
  }

  let records: dns.LookupAddress[];
  try {
    records = await dns.promises.lookup(rawHost, { all: true });
  } catch (err: unknown) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as NodeJS.ErrnoException).code)
        : "ENOTFOUND";
    // Domain tidak terdaftar / tidak aktif di DNS (bukan pelanggaran SSRF)
    return {
      parsedUrl,
      dnsResolved: false,
      validatedIp: null,
      family: null,
      dnsErrorCode: code,
    };
  }

  if (!records || records.length === 0) {
    return {
      parsedUrl,
      dnsResolved: false,
      validatedIp: null,
      family: null,
      dnsErrorCode: "ENODATA",
    };
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new UnsafeUrlError(
        "Domain mengarah ke alamat IP internal atau privat dan diblokir demi keamanan."
      );
    }
  }

  const preferred = records.find((r) => r.family === 4) || records[0];
  return {
    parsedUrl,
    dnsResolved: true,
    validatedIp: preferred.address,
    family: preferred.family === 6 ? 6 : 4,
  };
}
