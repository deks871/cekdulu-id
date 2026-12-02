import { parse } from "tldts";

export interface DomainInfo {
  hostname: string;
  registrableDomain: string;
  subdomain: string;
  publicSuffix: string;
  domainWithoutSuffix: string;
  isIp: boolean;
  isValid: boolean;
}

/**
 * Extracts accurate registrable domain (eTLD+1), subdomain, and public suffix
 * with full support for multi-part TLDs such as .co.id, .go.id, .ac.id, and .my.id.
 */
export function parseDomainInfo(input: string): DomainInfo {
  let hostname = "";
  try {
    const normalized =
      input.startsWith("http://") || input.startsWith("https://")
        ? input
        : `https://${input}`;
    hostname = new URL(normalized).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    hostname = input
      .trim()
      .toLowerCase()
      .replace(/^(https?:\/\/)?/, "")
      .split("/")[0]
      .split("?")[0]
      .split("#")[0]
      .split(":")[0]
      .replace(/\.$/, "");
  }

  if (!hostname) {
    return {
      hostname: "",
      registrableDomain: "",
      subdomain: "",
      publicSuffix: "",
      domainWithoutSuffix: "",
      isIp: false,
      isValid: false,
    };
  }

  const parsed = parse(hostname, { allowPrivateDomains: false });
  const isIp = Boolean(parsed.isIp);

  if (isIp) {
    return {
      hostname,
      registrableDomain: hostname,
      subdomain: "",
      publicSuffix: "",
      domainWithoutSuffix: hostname,
      isIp: true,
      isValid: true,
    };
  }

  const registrableDomain = parsed.domain || hostname;
  const subdomain = parsed.subdomain || "";
  const publicSuffix = parsed.publicSuffix || "";
  const domainWithoutSuffix =
    parsed.domainWithoutSuffix ||
    (publicSuffix && registrableDomain.endsWith(`.${publicSuffix}`)
      ? registrableDomain.slice(0, -(publicSuffix.length + 1))
      : registrableDomain.split(".")[0]);

  return {
    hostname,
    registrableDomain,
    subdomain,
    publicSuffix,
    domainWithoutSuffix,
    isIp: false,
    isValid: Boolean(parsed.isIcann || parsed.domain),
  };
}
