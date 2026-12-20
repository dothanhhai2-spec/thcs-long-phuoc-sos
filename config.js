/**
 * CẤU HÌNH BẢN CHÍNH THỨC v2.1 – THCS LONG PHƯỚC - TP. ĐỒNG NAI
 * Sao chép thành config.js (đã được .gitignore bảo vệ) hoặc bơm qua GitHub Secrets.
 */
window.APP_CONFIG = {
  environment: "production",
  schoolName: "THCS LONG PHƯỚC - TP. ĐỒNG NAI",
  appVersion: "2.1.0",
  sosHoldMs: 3000,
  chatCooldownMs: 2500,

  // Chặn VPN / Proxy nghiêm ngặt (Android Native VpnGuard + Server endpoint)
  blockVPN: false,
  vpnCheckEndpoint: "",

  // Google Maps API Key (Tùy chọn: để trích xuất địa chỉ đường/phường/xã tự động từ tọa độ khi kết thúc SOS)
  googleMapsApiKey: "",

  // URL chính thức của ứng dụng để chia sẻ / QR
  publicAppUrl: "[https://dothanhhai2-spec.github.io/thcs-long-phuoc-sos/](https://dothanhhai2-spec.github.io/thcs-long-phuoc-sos/)",

  // Firebase Production (bắt buộc khi bật đồng bộ đám mây)
  firebase: {
    apiKey: "",
    authDomain: "",
    projectId: "",
    storageBucket: "",
    messagingSenderId: "",
    appId: ""
  },

  // Firebase App Check (reCAPTCHA Enterprise site key cho Web)
  appCheckSiteKey: ""
};
