/**
 * Gắn Custom Claim { role: "moderator" } cho ĐÚNG 2 tài khoản quản trị duyệt bài.
 * Yêu cầu: đã cài firebase-admin (npm i -D firebase-admin) và đặt biến môi trường:
 *   GOOGLE_APPLICATION_CREDENTIALS=./serviceAccountKey.json
 *   MODERATOR_UID_1=<uid1>
 *   MODERATOR_UID_2=<uid2>
 *
 * Bảo mật: TUYỆT ĐỐI KHÔNG commit serviceAccountKey.json lên GitHub!
 */
import admin from "firebase-admin";

const uid1 = process.env.MODERATOR_UID_1?.trim();
const uid2 = process.env.MODERATOR_UID_2?.trim();

if (!uid1 || !uid2 || uid1 === uid2) {
  console.error("Vui lòng truyền đúng 2 MODERATOR_UID khác nhau (MODERATOR_UID_1, MODERATOR_UID_2).");
  process.exit(1);
}

admin.initializeApp({
  credential: admin.credential.applicationDefault()
});

async function run() {
  for (const [idx, uid] of [uid1, uid2].entries()) {
    await admin.auth().setCustomUserClaims(uid, { role: "moderator", slot: idx + 1 });
    console.log(`[OK] Đã cấp quyền moderator #${idx + 1} cho UID: ${uid}`);
  }
  console.log("Hoàn tất! 2 tài khoản cần đăng xuất và đăng nhập lại để nhận token mới.");
}

run().catch((err) => {
  console.error("[LỖI]", err);
  process.exit(1);
});
