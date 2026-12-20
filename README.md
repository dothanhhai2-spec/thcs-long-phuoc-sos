# Hộp Thư Ẩn Danh & SOS Khẩn Cấp – THCS LONG PHƯỚC - TP. ĐỒNG NAI (Bản Chính Thức v2.2)

Phiên bản **chính thức (Official Production)** tích hợp ảnh bìa tập thể Trường THCS Long Phước (`assets/cover-school.jpg`), giao diện **Apple Liquid Glass × Samsung One UI × Viettel `#EE0033`**, **Zero-PII**, **bất biến dữ liệu**, **chặn VPN/Proxy đa lớp**, và **tự động build APK Android ký số v2/v3**.

## Tính năng mới trong Bản Chính Thức v2.2

- **Ảnh bìa chính thức & giao diện đa nền tảng**: Responsive mượt mà từ điện thoại 1 tay đến máy tính bảng / PC (thanh điều hướng bên trái trên màn hình rộng).
- **Chặn VPN / Proxy nghiêm ngặt (`VpnGuard`)**:
  - **Android APK (tầng OS)**: Plugin native `android-templates/VpnGuardPlugin.java` kiểm tra trực tiếp `NetworkCapabilities.TRANSPORT_VPN`, các interface `tun/ppp/pptp/wg/tap/ipsec` và cấu hình HTTP proxy hệ thống.
  - **Server Zero-PII**: Cloud Function `functions/index.js` (`checkNetworkSafety`) kiểm tra header proxy & uy tín IP (tùy chọn `IPCHECK_API_KEY`) **mà không lưu hay log IP**.
  - Khi phát hiện VPN: lập tức khóa toàn màn hình (`#vpnLockOverlay`) và chặn mọi thao tác cho tới khi tắt VPN.
- **Thoát nhanh ẩn nấp (Quick Exit)**: Bấm biểu tượng `🧮` trên thanh tiêu đề để ngụy trang ngay sang màn hình máy tính bỏ túi hoạt động thật.
- **Đường dây nóng 1 chạm**: `111` (Bảo vệ trẻ em), `113` (Công an), `115` (Cấp cứu y tế).
- **Bảng trạng thái An ninh & Hướng dẫn đa nền tảng** tích hợp trực tiếp trong app.
- **App Check bắt buộc**: `firestore.rules` đã khóa cứng `request.appCheck != null` cho toàn bộ thao tác ghi.

## Hướng dẫn triển khai & sử dụng đa nền tảng

### 1. Triển khai Backend & GitHub Actions (Dành cho Quản trị nhà trường)
1. Push toàn bộ thư mục này lên GitHub (`main`).
2. Triển khai Rules + Cloud Function kiểm tra VPN:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes,storage,functions
   ```
3. Gắn Custom Claim `role: "moderator"` cho **đúng 2 tài khoản duyệt bài** (không commit `serviceAccountKey.json`):
   ```bash
   GOOGLE_APPLICATION_CREDENTIALS=./serviceAccountKey.json \
   MODERATOR_UID_1=<UID_1> MODERATOR_UID_2=<UID_2> \
   npm run set-moderators
   ```
4. Vào **GitHub → Settings → Secrets and variables → Actions** thêm các biến: `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID`, `APP_CHECK_SITE_KEY`, `VPN_CHECK_ENDPOINT`, `PUBLIC_APP_URL` (và các secret `ANDROID_KEYSTORE_*` để ký Release v2/v3).
5. Chạy **Actions → Build Official Signed Android APK (v2.2)** để tải `.apk` + `.sha256`.

### 2. Cách sử dụng trên mọi thiết bị
- **Android**: Cài file `.apk` (hoặc mở web trên Chrome → *Cài đặt ứng dụng*). Tắt VPN / 1.1.1.1 WARP trước khi mở.
- **iPhone / iPad (iOS)**: Mở bằng **Safari** → nhấn **Chia sẻ** → **Thêm vào Màn hình chính**.
- **Máy tính (Windows / macOS)**: Mở bằng **Chrome / Edge** → nhấn biểu tượng **Install App** trên thanh địa chỉ.


## Cập nhật v2.2
- **Đăng trực tiếp không cần duyệt**: Bài viết hợp lệ đăng thẳng lên diễn đàn (`status: "approved"`).
- **Tự động chặn spam**: Chặn ngay ở cả Client và `firestore.rules` với bài viết quá ngắn (<15 ký tự hoặc <3 từ), lặp ký tự bất thường, quá nhiều ký hiệu rác, hoặc gửi dồn (cooldown 12 giây).
- **Quản trị có quyền xóa bài/bình luận spam**: Đã mở quyền `delete` trong `firestore.rules` cho `role == 'moderator'` đối với `type == 'letter'`, bình luận và tin nhắn chat spam (riêng **SOS khẩn cấp** luôn bất biến không thể xóa).
- **Bình luận ẩn danh dưới mọi bài viết**: Hỗ trợ thảo luận ẩn danh theo phiên kèm chống spam và quyền xóa spam cho quản trị viên.
