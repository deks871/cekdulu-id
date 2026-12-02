import * as https from "https";
import * as http from "http";
import * as tls from "tls";
import * as dns from "dns";
import { assertSafeUrl, UnsafeUrlError } from "./networkSecurity";

export const MAX_RESPONSE_BYTES = 512 * 1024; // 512 KB

export interface FetchDiagnostics {
  status: "SUCCESS" | "FAILED" | "TIMEOUT";
  statusCode: number | null;
  finalUrl: string;
  redirectCount: number;
  failureReason: string | null;
  hasSslError: boolean;
  sslErrorDetails: string | null;
  isWafBlocked: boolean;
  isSsrfBlocked: boolean;
  contentType: string | null;
  truncated: boolean;
  html: string | null;
}

function createPinnedLookup(validatedIp: string, family: 4 | 6) {
  return (
    _hostname: string,
    options: dns.LookupOptions,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | dns.LookupAddress[],
      family?: number
    ) => void
  ) => {
    if (options && (options as { all?: boolean }).all) {
      callback(null, [{ address: validatedIp, family }]);
    } else {
      callback(null, validatedIp, family);
    }
  };
}

export async function fetchDiagnostic(
  targetUrl: string,
  maxRedirects = 5
): Promise<FetchDiagnostics> {
  let redirects = 0;
  let hasSslError = false;
  let sslErrorDetails: string | null = null;

  const doRequest = async (urlStr: string): Promise<FetchDiagnostics> => {
    let safeTarget;
    try {
      safeTarget = await assertSafeUrl(urlStr);
    } catch (err) {
      const isSsrf = err instanceof UnsafeUrlError;
      return {
        status: "FAILED",
        statusCode: null,
        finalUrl: urlStr,
        redirectCount: redirects,
        failureReason:
          err instanceof Error ? err.message : "URL tidak aman atau tidak valid.",
        hasSslError,
        sslErrorDetails,
        isWafBlocked: false,
        isSsrfBlocked: isSsrf,
        contentType: null,
        truncated: false,
        html: null,
      };
    }

    if (!safeTarget.dnsResolved || !safeTarget.validatedIp || !safeTarget.family) {
      return {
        status: "FAILED",
        statusCode: null,
        finalUrl: urlStr,
        redirectCount: redirects,
        failureReason:
          "Domain tidak terdaftar / tidak aktif di DNS (konten halaman tidak dapat diambil).",
        hasSslError,
        sslErrorDetails,
        isWafBlocked: false,
        isSsrfBlocked: false,
        contentType: null,
        truncated: false,
        html: null,
      };
    }

    const { parsedUrl, validatedIp, family } = safeTarget;
    const isHttps = parsedUrl.protocol === "https:";
    const requester = isHttps ? https : http;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (diag: FetchDiagnostics) => {
        if (!settled) {
          settled = true;
          resolve(diag);
        }
      };

      const options: https.RequestOptions = {
        method: "GET",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
          "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        },
        timeout: 6000,
        rejectUnauthorized: false,
        lookup: createPinnedLookup(validatedIp, family) as unknown as https.RequestOptions["lookup"],
      };

      const req = requester.request(parsedUrl, options, (res) => {
        if (isHttps) {
          const tlsSocket = res.socket as tls.TLSSocket;
          if (tlsSocket && !tlsSocket.authorized) {
            hasSslError = true;
            sslErrorDetails =
              tlsSocket.authorizationError?.toString() || "Unknown SSL Error";
          }
        }

        const statusCode = res.statusCode || 500;
        const contentTypeHeader = res.headers["content-type"];
        const contentType = Array.isArray(contentTypeHeader)
          ? contentTypeHeader[0]
          : contentTypeHeader || null;

        // Handle Redirects safely (each hop will re-run assertSafeUrl)
        if (statusCode >= 300 && statusCode < 400 && res.headers.location) {
          res.resume();
          if (redirects >= maxRedirects) {
            return finish({
              status: "FAILED",
              statusCode,
              finalUrl: urlStr,
              redirectCount: redirects,
              failureReason:
                "Terlalu banyak pengalihan (Too many redirects). Taktik ini sering digunakan untuk menyembunyikan URL tujuan akhir.",
              hasSslError,
              sslErrorDetails,
              isWafBlocked: false,
              isSsrfBlocked: false,
              contentType,
              truncated: false,
              html: null,
            });
          }

          redirects++;
          let nextUrl: string;
          try {
            nextUrl = new URL(res.headers.location, urlStr).toString();
          } catch {
            return finish({
              status: "FAILED",
              statusCode,
              finalUrl: urlStr,
              redirectCount: redirects,
              failureReason: "Header lokasi redirect tidak valid.",
              hasSslError,
              sslErrorDetails,
              isWafBlocked: false,
              isSsrfBlocked: false,
              contentType,
              truncated: false,
              html: null,
            });
          }

          doRequest(nextUrl).then(finish);
          return;
        }

        const isBinaryContent =
          Boolean(contentType) &&
          !/text\/|application\/(xhtml\+xml|xml|json|javascript)/i.test(
            contentType!
          );

        if (isBinaryContent) {
          res.resume();
          return finish({
            status: statusCode >= 400 ? "FAILED" : "SUCCESS",
            statusCode,
            finalUrl: urlStr,
            redirectCount: redirects,
            failureReason:
              statusCode >= 400
                ? `Server mengembalikan status error (${statusCode}).`
                : null,
            hasSslError,
            sslErrorDetails,
            isWafBlocked: statusCode === 403 || statusCode === 429,
            isSsrfBlocked: false,
            contentType,
            truncated: false,
            html: null,
          });
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let truncated = false;

        const finalizeResponse = () => {
          const body = Buffer.concat(chunks).toString("utf-8");
          let failureReason: string | null = null;
          let status: "SUCCESS" | "FAILED" = "SUCCESS";
          let isWafBlocked = false;

          if (statusCode >= 400) {
            status = "FAILED";
            const serverHeader = Array.isArray(res.headers.server)
              ? res.headers.server.join(",")
              : res.headers.server || "";

            if (
              statusCode === 403 &&
              (serverHeader.toLowerCase().includes("cloudflare") ||
                body.toLowerCase().includes("cloudflare"))
            ) {
              isWafBlocked = true;
              failureReason =
                "Situs menggunakan proteksi anti-bot / WAF (Cloudflare 403).";
            } else if (statusCode === 403 || statusCode === 429) {
              isWafBlocked = true;
              failureReason = `Situs membatasi akses pemindaian otomatis (${statusCode}).`;
            } else if (statusCode === 404) {
              failureReason = "Halaman tidak ditemukan (404 Not Found).";
            } else {
              failureReason = `Server mengembalikan status error (${statusCode}).`;
            }
          }

          finish({
            status,
            statusCode,
            finalUrl: urlStr,
            redirectCount: redirects,
            failureReason,
            hasSslError,
            sslErrorDetails,
            isWafBlocked,
            isSsrfBlocked: false,
            contentType,
            truncated,
            html: body,
          });
        };

        res.on("data", (chunk: Buffer | string) => {
          if (truncated) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (totalBytes + buf.length > MAX_RESPONSE_BYTES) {
            const remaining = MAX_RESPONSE_BYTES - totalBytes;
            if (remaining > 0) {
              chunks.push(buf.subarray(0, remaining));
              totalBytes += remaining;
            }
            truncated = true;
            req.destroy();
            finalizeResponse();
            return;
          }
          chunks.push(buf);
          totalBytes += buf.length;
        });

        res.on("end", () => {
          if (!truncated) {
            finalizeResponse();
          }
        });

        res.on("error", () => {
          if (!settled) {
            finalizeResponse();
          }
        });
      });

      req.on("error", (err: NodeJS.ErrnoException) => {
        if (settled) return;

        let failureReason = err.message;
        if (
          err.code === "CERT_HAS_EXPIRED" ||
          err.code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
          err.code === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
          err.message.includes("SSL") ||
          err.message.includes("certificate")
        ) {
          hasSslError = true;
          sslErrorDetails = err.message;
          failureReason =
            "Kegagalan negosiasi SSL/TLS. Sertifikat tidak valid atau tidak sesuai standar HTTPS.";
        } else if (err.code === "ECONNRESET") {
          failureReason =
            "Koneksi diputus secara sepihak oleh server (Connection Reset).";
        } else if (err.code === "ENOTFOUND") {
          failureReason =
            "Domain tidak dapat ditemukan (DNS lookup failed). Situs mungkin tidak aktif.";
        }

        finish({
          status: "FAILED",
          statusCode: null,
          finalUrl: urlStr,
          redirectCount: redirects,
          failureReason,
          hasSslError,
          sslErrorDetails,
          isWafBlocked: false,
          isSsrfBlocked: false,
          contentType: null,
          truncated: false,
          html: null,
        });
      });

      req.on("timeout", () => {
        req.destroy();
        finish({
          status: "TIMEOUT",
          statusCode: null,
          finalUrl: urlStr,
          redirectCount: redirects,
          failureReason:
            "Koneksi terputus karena batas waktu habis (Timeout). Server lambat merespons atau tidak aktif.",
          hasSslError,
          sslErrorDetails,
          isWafBlocked: false,
          isSsrfBlocked: false,
          contentType: null,
          truncated: false,
          html: null,
        });
      });

      req.end();
    });
  };

  return doRequest(targetUrl);
}
