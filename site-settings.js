/**
 * =====================================================================
 * FILE TÙY CHỈNH DỄ DÀNG DÀNH CHO NHÀ TRƯỜNG (site-settings.js)
 * Bạn có thể sửa trực tiếp file này trên GitHub để cập nhật ứng dụng
 * mà KHÔNG cần chạm vào code phức tạp trong app.js hay styles.css.
 * =====================================================================
 */
window.SITE_SETTINGS = {
  // 1. Thông tin hiển thị
  schoolName: "THCS LONG PHƯỚC - TP. ĐỒNG NAI",
  appTitle: "Hộp Thư Ẩn Danh & SOS Khẩn Cấp",
  versionLabel: "CHÍNH THỨC v3.1",
  coverImage: "./assets/cover-school.jpg",

  // 2. Màu chủ đạo (mặc định Viettel Red #EE0033)
  accentColor: "#EE0033",
  accentColorDeep: "#B50026",

  // 3. Thông báo nhanh đầu trang (đổi enabled: false nếu muốn ẩn)
  announcement: {
    enabled: true,
    text: "Mọi góp ý ẩn danh đều được bảo mật Zero-PII. Khi gặp nguy hiểm thực sự, hãy giữ chặt nút SOS đủ 3 giây."
  },

  // 4. Quy tắc SOS & Chống spam (tự động chặn bài rác)
  sosHoldSeconds: 3,
  spamFilter: {
    minLetterChars: 15,
    minLetterWords: 3,
    minCommentChars: 4,
    postCooldownSeconds: 12,
    commentCooldownSeconds: 2.5
  },

  // 5. Đường dây nóng khẩn cấp 1 chạm
  hotlines: [
    { number: "111", label: "Bảo vệ trẻ em", urgent: false },
    { number: "113", label: "Công an khẩn cấp", urgent: true },
    { number: "114", label: "Cứu hỏa / Cứu nạn", urgent: false },
    { number: "115", label: "Cấp cứu y tế", urgent: false }
  ],

  // 5B. Số điện thoại cơ quan/nhà trường địa phương (tùy chọn – điền vào để hiện nút gọi nhanh)
  // Ví dụ: localAuthorityPhone: "0251xxxxxxx"
  localAuthorityPhone: "",
  localAuthorityLabel: "Công an / BGH địa phương",

  // 6. Danh mục bài viết
  categories: [
    { id: "an-toan", label: "An toàn học đường" },
    { id: "tam-ly", label: "Tư vấn tâm lý" },
    { id: "co-so-vat-chat", label: "Cơ sở vật chất" },
    { id: "gop-y", label: "Góp ý chung" }
  ]
};
