/**
 * Firebase Cloud Function (Zero-PII): Kiểm tra VPN / Proxy / Hosting IP ở phía server.
 * NGUYÊN TẮC: TUYỆT ĐỐI KHÔNG ghi log hoặc lưu trữ IP của học sinh vào Database.
 * Chỉ trả về { vpnDetected: boolean, reason: string }.
 *
 * Biến môi trường tùy chọn (Secret Manager):
 *   IPCHECK_API_KEY (tùy chọn cho dịch vụ ipinfo.io / ipqualityscore / proxycheck.io)
 */
import { onRequest } from "firebase-functions/v2/https";

export const checkNetworkSafety = onRequest(
  { region: "asia-southeast1", cors: true },
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");

    // Lấy IP tạm thời trong RAM chỉ để kiểm tra proxy/VPN, không lưu hay log
    const forwarded = String(req.headers["x-forwarded-for"] || "");
    const ip = forwarded.split(",")[0].trim() || req.ip || "";

    // Bỏ qua IP loopback / private LAN khi kiểm thử nội bộ
    if (!ip || ip === "::1" || ip.startsWith("127.") || ip.startsWith("192.168.") || ip.startsWith("10.")) {
      res.status(200).json({ vpnDetected: false, source: "server-local" });
      return;
    }

    // 1. Kiểm tra header proxy đáng ngờ
    const hasProxyHeader = Boolean(
      req.headers["via"] || req.headers["x-proxy-id"] || req.headers["forwarded"]
    );
    if (hasProxyHeader) {
      res.status(200).json({ vpnDetected: true, reason: "proxy-header", source: "server-header" });
      return;
    }

    // 2. Nếu có IPCHECK_API_KEY (ví dụ proxycheck.io), xác minh VPN/Proxy chính xác
    const apiKey = process.env.IPCHECK_API_KEY || "";
    if (apiKey) {
      try {
        const resp = await fetch(`https://proxycheck.io/v2/${encodeURIComponent(ip)}?key=${encodeURIComponent(apiKey)}&vpn=1&asn=1`, {
          method: "GET",
          signal: AbortSignal.timeout(4000)
        });
        const data = await resp.json();
        const entry = data && data[ip];
        const isVpn = entry && (entry.proxy === "yes" || entry.type === "VPN" || entry.type === "Tor");
        res.status(200).json({
          vpnDetected: Boolean(isVpn),
          reason: isVpn ? String(entry.type || "vpn") : "clean",
          source: "server-reputation"
        });
        return;
      } catch (_) {
        // Nếu dịch vụ ngoài tạm lỗi, không khóa nhầm học sinh
      }
    }

    res.status(200).json({ vpnDetected: false, source: "server-basic" });
  }
);
