# Hướng dẫn tự chỉnh sửa dự án về sau (v3.0)

Dự án đã được tách gọn để bạn có thể **mở trực tiếp trên GitHub → bấm biểu tượng cây bút (Edit)** và sửa nhanh mà không sợ làm hỏng ứng dụng:

| Muốn thay đổi gì? | Mở file nào? | Ghi chú nhanh |
|---|---|---|
| Tên trường, thông báo đầu trang, màu chủ đạo (`#EE0033`), hotline, số ký tự chặn spam, số giây giữ SOS | `site-settings.js` | File dễ sửa nhất, viết hoàn toàn bằng tiếng Việt |
| Ảnh bìa nhà trường | `assets/cover-school.jpg` | Ghi đè file ảnh cùng tên (nên chọn ảnh ngang ~1600px) |
| Khóa Firebase, App Check, VPN Check Endpoint, Google Maps API Key | **GitHub Secrets** (hoặc `config.js` local) | Tuyệt đối không commit mật khẩu/key thật lên GitHub |
| Quyền xóa spam / chặn spam phía máy chủ | `firestore.rules` | Sau khi sửa chạy `firebase deploy --only firestore:rules` |
| Cấp/đổi 2 tài khoản quản trị | `scripts/set-moderators.mjs` | Chạy trên máy cá nhân với `serviceAccountKey.json` |
| Cài đặt build APK Android | `.github/workflows/build-apk.yml` | Tự chạy lại mỗi khi push lên nhánh `main` |

## Các nâng cấp mới trong v3.0
- **`site-settings.js`**: Tách cấu hình giao diện & nội dung để sửa trong 10 giây.
- **Tìm kiếm & Lọc theo chủ đề**: Lọc nhanh bài viết ngay trên diễn đàn (`Tất cả`, `An toàn học đường`, `Tư vấn tâm lý`, `Cơ sở vật chất`, `Góp ý chung`, `⭐ Đã lưu`).
- **Đánh dấu lưu bài (Bookmark)**: Lưu cục bộ những bài quan trọng trên máy để xem lại nhanh.
- **Thông báo trường học**: Dải thông báo kính mờ đầu trang chỉnh từ `site-settings.js`.
- **Nút tăng cỡ chữ (`A+`)**: Hỗ trợ giáo viên/phụ huynh và học sinh dễ đọc hơn.
- **In / Xuất Báo Cáo Khẩn Cấp (PDF)**: Nút in báo cáo chuẩn trong tab **Lưu & Hướng dẫn** liệt kê các cảnh báo SOS, link Google Maps và mã kiểm tra toàn vẹn SHA-256.
