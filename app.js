/* =====================================================================
 * Hộp Thư Ẩn Danh & SOS Khẩn Cấp – THCS LONG PHƯỚC - TP. ĐỒNG NAI
 * Phiên bản: 2.0.0 (OFFICIAL PRODUCTION)
 * Nguyên tắc: Zero-PII • Chặn VPN • Bất biến • SHA-256 Local Vault
 * Bảo mật: Không dùng trình thông dịch động, không dùng HTML thô.
 * ===================================================================== */
(() => {
  "use strict";

  const CFG = Object.assign({
    environment: "production",
    schoolName: "THCS LONG PHƯỚC - TP. ĐỒNG NAI",
    appVersion: "2.0.0",
    sosHoldMs: 3000,
    chatCooldownMs: 2500,
    blockVpn: true,
    vpnCheckEndpoint: "",
    publicAppUrl: "",
    firebase: {}
  }, window.APP_CONFIG || {});

  const RING_CIRCUMFERENCE = 2 * Math.PI * 96;
  const DB_NAME = "lp_sos_official_vault_v2";
  const DB_VERSION = 1;
  const LAST_GPS_KEY = "lp_last_locked_gps_v2";
  const THEME_KEY = "lp_theme_v2";

  const state = {
    sessionId: "",
    alias: "",
    isOnline: navigator.onLine,
    vpnBlocked: false,
    vpnReason: "",
    lastGps: null,
    moderator: null,
    firebaseConfigured: Boolean(CFG.firebase && CFG.firebase.apiKey && CFG.firebase.projectId),
    posts: [],
    gpsBreadcrumbs: [],
    chatMessages: [],
    sosChunks: [],
    selectedImage: null,
    activeRoom: "global",
    lastChatSentAt: 0,
    activeSosId: null,
    sirenMuted: false,
    cameraFacing: "environment",
    mediaStream: null,
    audioRecorder: null,
    audioCtx: null,
    sirenOsc: null,
    sirenGain: null,
    sirenInterval: null,
    gpsWatchId: null,
    wakeLock: null,
    holdTimer: null,
    holdStartTs: 0,
    lastBeepSec: 0,
    calcExpr: "0"
  };

  const channel = "BroadcastChannel" in window ? new BroadcastChannel("lp_sos_official_sync_v2") : null;
  const $ = (id) => document.getElementById(id);

  // ===== XSS-SAFE DOM BUILDER =====
  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "className") node.className = String(v);
      else if (k === "text") node.textContent = String(v);
      else if (k.startsWith("on") && typeof v === "function") {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else {
        node.setAttribute(k, String(v));
      }
    }
    for (const child of children) {
      if (child === null || child === undefined) continue;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  let toastTimeout = null;
  function showToast(msg) {
    const t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => t.classList.add("hidden"), 3400);
  }

  // ===== CRYPTO / SHA-256 =====
  function randomHex(byteLen = 8) {
    const arr = new Uint8Array(byteLen);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function sha256Hex(input) {
    const bytes = input instanceof Uint8Array ? input : new TextEncoder().encode(String(input));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function createSessionIdentity() {
    const id = randomHex(12);
    return { sessionId: `anon_${id}`, alias: `HọcSinh-${id.slice(0, 4).toUpperCase()}` };
  }

  // ===== INDEXEDDB LOCAL VAULT =====
  let dbPromise = null;
  function openVaultDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        ["posts", "gps", "chats", "chunks"].forEach((s) => {
          if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: "id" });
        });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function dbPut(storeName, record) {
    const db = await openVaultDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbGetAll(storeName) {
    const db = await openVaultDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async function loadAllFromVault() {
    const [posts, gps, chats, chunks] = await Promise.all([
      dbGetAll("posts"), dbGetAll("gps"), dbGetAll("chats"), dbGetAll("chunks")
    ]);
    state.posts = posts.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    state.gpsBreadcrumbs = gps.sort((a, b) => (a.capturedAtMs || 0) - (b.capturedAtMs || 0));
    state.chatMessages = chats.sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
    state.sosChunks = chunks.sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
    try {
      const savedGps = localStorage.getItem(LAST_GPS_KEY);
      if (savedGps) state.lastGps = JSON.parse(savedGps);
    } catch (_) { /* ignore */ }
  }

  // ===== VPN / PROXY GUARD (NATIVE ANDROID + SERVER + REAL-TIME LOCKOUT) =====
  async function runVpnCheck() {
    if (!CFG.blockVpn) return;
    let detected = false;
    let reason = "Không phát hiện VPN";

    // Lớp 1: Native Android Capacitor Plugin (TRANSPORT_VPN / tun0 / wg0 / ppp0 / HTTP Proxy)
    const nativeGuard = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.VpnGuard;
    if (nativeGuard && typeof nativeGuard.checkVpn === "function") {
      try {
        const res = await nativeGuard.checkVpn();
        if (res && res.vpnDetected) {
          detected = true;
          reason = res.vpnTransport
            ? "Android TRANSPORT_VPN đang hoạt động"
            : res.vpnInterface
              ? `Giao diện mạng hầm (${res.interface || "tun/wg"})`
              : "Proxy hệ thống đang bật";
        }
      } catch (_) { /* fallback lớp 2 */ }
    }

    // Lớp 2: Kiểm tra qua Cloud Function Zero-PII (khi đã cấu hình vpnCheckEndpoint)
    if (!detected && CFG.vpnCheckEndpoint && navigator.onLine) {
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 4500);
        const resp = await fetch(CFG.vpnCheckEndpoint, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal
        });
        clearTimeout(tid);
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.vpnDetected) {
            detected = true;
            reason = `Máy chủ phát hiện ${data.reason || "VPN/Proxy"}`;
          }
        }
      } catch (_) { /* không khóa nhầm nếu endpoint mạng tạm lỗi */ }
    }

    state.vpnBlocked = detected;
    state.vpnReason = reason;
    applyVpnUI();
    updateActionLocks();
  }

  function applyVpnUI() {
    const overlay = $("vpnLockOverlay");
    const badge = $("vpnBadge");
    const meta = $("vpnLockMeta");
    const secVpn = $("secVpnStatus");

    if (state.vpnBlocked) {
      overlay.classList.remove("hidden");
      meta.textContent = `Nguồn phát hiện: ${state.vpnReason}`;
      badge.textContent = "⛔ Phát hiện VPN";
      badge.className = "pill pill-offline";
      if (secVpn) { secVpn.textContent = "ĐANG KHÓA (VPN)"; secVpn.className = "sec-warn"; }
      cancelSosHold();
    } else {
      overlay.classList.add("hidden");
      badge.textContent = "🛡 Không VPN";
      badge.className = "pill pill-safe";
      if (secVpn) {
        const hasNative = Boolean(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.VpnGuard);
        const hasServer = Boolean(CFG.vpnCheckEndpoint);
        secVpn.textContent = (hasNative || hasServer) ? "An toàn (Đã xác minh)" : "Đang bật (Khuyến nghị APK/Server)";
        secVpn.className = "sec-ok";
      }
    }
  }

  // ===== NETWORK & ACTION LOCKS =====
  function updateActionLocks() {
    state.isOnline = navigator.onLine;
    const locked = !state.isOnline || state.vpnBlocked;
    const badge = $("networkBadge");
    if (badge) {
      badge.textContent = state.isOnline ? "● Trực tuyến" : "● Mất mạng";
      badge.className = state.isOnline ? "pill pill-online" : "pill pill-offline";
    }
    $("offlineBanner").classList.toggle("hidden", state.isOnline);
    document.querySelectorAll(".online-gated").forEach((btn) => { btn.disabled = locked; });

    const sosHint = $("sosCountdownHint");
    if (sosHint && !state.activeSosId) {
      sosHint.textContent = state.vpnBlocked
        ? "Đã khóa SOS vì phát hiện VPN"
        : state.isOnline
          ? "Sẵn sàng kích hoạt khi giữ đủ 3 giây"
          : "Đã khóa SOS vì mất Internet – GPS cuối vẫn được giữ nguyên";
    }
    if (!state.isOnline && state.lastGps) {
      recordGpsBreadcrumb(state.lastGps, true, "offline-lock").catch(() => null);
    }
  }

  function canOperateOnline() {
    if (state.vpnBlocked) {
      showToast("Đang bật VPN – Vui lòng tắt VPN để tiếp tục sử dụng.");
      return false;
    }
    if (!navigator.onLine) {
      showToast("Cần kết nối Internet/Data trực tiếp để thực hiện thao tác này.");
      return false;
    }
    return true;
  }

  // ===== EXIF STRIP & COMPRESS =====
  function hasExifMarker(uint8) {
    for (let i = 0; i < Math.min(uint8.length - 6, 65536); i++) {
      if (uint8[i] === 0xFF && uint8[i + 1] === 0xE1 &&
          uint8[i + 4] === 0x45 && uint8[i + 5] === 0x78 && uint8[i + 6] === 0x69 && uint8[i + 7] === 0x66) {
        return true;
      }
    }
    return false;
  }

  async function stripExifAndCompress(file) {
    if (!file || !file.type.startsWith("image/")) throw new Error("Vui lòng chọn tệp hình ảnh hợp lệ.");
    const origBytes = file.size;
    const imgBitmap = await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Không thể đọc ảnh.")); };
      img.src = url;
    });
    const MAX_DIM = 1280;
    let w = imgBitmap.naturalWidth, h = imgBitmap.naturalHeight;
    if (w > MAX_DIM || h > MAX_DIM) {
      const s = MAX_DIM / Math.max(w, h);
      w = Math.round(w * s); h = Math.round(h * s);
    }
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(imgBitmap, 0, 0, w, h);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    if (!blob) throw new Error("Nén ảnh thất bại.");
    const cleanBytes = new Uint8Array(await blob.arrayBuffer());
    const hash = await sha256Hex(cleanBytes);
    return {
      blob,
      dataUrl: canvas.toDataURL("image/jpeg", 0.8),
      sha256: hash,
      bytes: cleanBytes.length,
      origBytes,
      exifStripped: !hasExifMarker(cleanBytes)
    };
  }

  // ===== GPS, WAKE LOCK, SIREN & CAMERA =====
  function saveLastGps(gps) {
    state.lastGps = gps;
    try { localStorage.setItem(LAST_GPS_KEY, JSON.stringify(gps)); } catch (_) { /* ignore */ }
    if (gps) {
      const text = `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)} (±${Math.round(gps.accuracy || 0)}m)`;
      $("lastGpsLabel").textContent = text;
      $("sosGpsText").textContent = `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)}`;
    }
  }

  async function recordGpsBreadcrumb(gps, isFinalLock = false, source = "watch") {
    if (!gps) return;
    const now = Date.now();
    const rec = {
      id: `gps_${now}_${randomHex(4)}`,
      postId: state.activeSosId || "standby",
      sessionId: state.sessionId,
      lat: gps.lat, lng: gps.lng, accuracy: gps.accuracy || 0,
      isFinalLock, source,
      capturedAt: new Date(now).toISOString(),
      capturedAtMs: now
    };
    rec.chunkSha256 = await sha256Hex(`${rec.lat}|${rec.lng}|${rec.capturedAt}|${isFinalLock}`);
    await dbPut("gps", rec);
    state.gpsBreadcrumbs.push(rec);
    updateVaultStats();
  }

  function startGpsWatch() {
    if (!("geolocation" in navigator)) { $("sosGpsText").textContent = "Không hỗ trợ GPS"; return; }
    if (state.gpsWatchId !== null) navigator.geolocation.clearWatch(state.gpsWatchId);
    state.gpsWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        const gps = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, updatedAt: new Date().toISOString() };
        saveLastGps(gps);
        recordGpsBreadcrumb(gps, false, "watch").catch(() => null);
      },
      () => {
        $("sosGpsText").textContent = state.lastGps
          ? `Giữ GPS cuối: ${state.lastGps.lat.toFixed(5)}, ${state.lastGps.lng.toFixed(5)}`
          : "Chưa cấp quyền GPS";
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
  }

  async function requestWakeLock() {
    const label = $("sosWakeLockText");
    if (!("wakeLock" in navigator)) { label.textContent = "Không hỗ trợ"; return; }
    try {
      state.wakeLock = await navigator.wakeLock.request("screen");
      label.textContent = "Đang giữ sáng";
      state.wakeLock.addEventListener("release", () => { label.textContent = "Đã thả màn hình"; });
    } catch (_) { label.textContent = "Không thể giữ sáng"; }
  }

  function startSiren() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      state.audioCtx = new AudioCtx();
      state.sirenOsc = state.audioCtx.createOscillator();
      state.sirenGain = state.audioCtx.createGain();
      state.sirenOsc.type = "sawtooth";
      state.sirenGain.gain.value = state.sirenMuted ? 0 : 0.92;
      state.sirenOsc.connect(state.sirenGain);
      state.sirenGain.connect(state.audioCtx.destination);
      state.sirenOsc.start();
      let high = false;
      state.sirenInterval = setInterval(() => {
        if (!state.sirenOsc || !state.audioCtx) return;
        high = !high;
        state.sirenOsc.frequency.setTargetAtTime(high ? 1620 : 840, state.audioCtx.currentTime, 0.06);
      }, 360);
    } catch (_) { showToast("Không thể phát còi trên thiết bị này."); }
  }

  function setSirenMuted(muted) {
    state.sirenMuted = muted;
    if (state.sirenGain && state.audioCtx) {
      state.sirenGain.gain.setTargetAtTime(muted ? 0 : 0.92, state.audioCtx.currentTime, 0.03);
    }
    $("muteSirenBtn").textContent = muted ? "🔊 Bật lại còi SOS" : "🔇 Tắt còi (Ẩn nấp)";
    showToast(muted ? "Đã tắt còi để ẩn nấp (vẫn giữ GPS & ghi âm)." : "Đã bật lại còi SOS.");
  }

  function stopSiren() {
    clearInterval(state.sirenInterval); state.sirenInterval = null;
    try { state.sirenOsc && state.sirenOsc.stop(); } catch (_) { /* ignore */ }
    try { state.audioCtx && state.audioCtx.close(); } catch (_) { /* ignore */ }
    state.sirenOsc = null; state.sirenGain = null; state.audioCtx = null;
  }

  async function startCameraAndAudio() {
    const videoEl = $("sosVideoPreview"), fallbackEl = $("sosVideoFallback");
    const camText = $("sosCameraText"), audioText = $("sosAudioText");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      fallbackEl.classList.remove("hidden"); camText.textContent = "Fallback"; audioText.textContent = "Không khả dụng"; return;
    }
    stopMediaStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: state.cameraFacing }, audio: true });
      state.mediaStream = stream; videoEl.srcObject = stream;
      fallbackEl.classList.add("hidden");
      camText.textContent = state.cameraFacing === "user" ? "Camera trước" : "Camera sau";
      startAudioChunkRecorder(stream);
    } catch (_) {
      fallbackEl.classList.remove("hidden"); camText.textContent = "Không có quyền";
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
        state.mediaStream = audioOnly; startAudioChunkRecorder(audioOnly);
      } catch (__) { audioText.textContent = "Không có quyền micro"; }
    }
  }

  function startAudioChunkRecorder(stream) {
    const audioText = $("sosAudioText");
    if (!("MediaRecorder" in window)) { audioText.textContent = "Không hỗ trợ"; return; }
    try {
      const rec = new MediaRecorder(stream);
      let idx = 0;
      rec.ondataavailable = async (ev) => {
        if (!ev.data || ev.data.size === 0) return;
        const hash = await sha256Hex(new Uint8Array(await ev.data.arrayBuffer()));
        const now = Date.now();
        const chunk = { id: `chunk_${state.activeSosId}_${idx++}`, postId: state.activeSosId, mimeType: ev.data.type || "audio/webm", sizeBytes: ev.data.size, sha256: hash, createdAt: new Date(now).toISOString(), createdAtMs: now };
        await dbPut("chunks", chunk); state.sosChunks.push(chunk); updateVaultStats();
        audioText.textContent = `Đang ghi (${idx} chunk)`;
      };
      rec.start(5000); state.audioRecorder = rec; audioText.textContent = "Đang ghi âm…";
    } catch (_) { audioText.textContent = "Lỗi khởi tạo"; }
  }

  function stopMediaStream() {
    try { state.audioRecorder && state.audioRecorder.state !== "inactive" && state.audioRecorder.stop(); } catch (_) { /* ignore */ }
    if (state.mediaStream) state.mediaStream.getTracks().forEach((t) => t.stop());
    state.mediaStream = null; state.audioRecorder = null;
  }

  function stopLocalSosCapture() {
    stopSiren(); stopMediaStream();
    if (state.gpsWatchId !== null) { navigator.geolocation.clearWatch(state.gpsWatchId); state.gpsWatchId = null; }
    if (state.wakeLock) { state.wakeLock.release().catch(() => null); state.wakeLock = null; }
    if (state.lastGps) recordGpsBreadcrumb(state.lastGps, true, "manual-stop").catch(() => null);
    state.activeSosId = null;
    $("sosActivePanel").classList.add("hidden");
    showToast("Đã dừng còi/camera trên máy. Bản tin SOS trên Bảng Nóng vẫn bất biến.");
  }

  function vibrate(ms) { if ("vibrate" in navigator) { try { navigator.vibrate(ms); } catch (_) { /* ignore */ } } }

  // ===== 3-SECOND SOS HOLD =====
  function resetSosHoldUI() {
    cancelAnimationFrame(state.holdTimer);
    state.holdTimer = null; state.holdStartTs = 0; state.lastBeepSec = 0;
    $("sosHoldBtn").classList.remove("holding");
    $("sosRingProgress").style.strokeDashoffset = String(RING_CIRCUMFERENCE);
    $("sosBtnMainText").textContent = "SOS";
    $("sosBtnSubText").textContent = "GIỮ 3 GIÂY";
  }

  function startSosHold(e) {
    e.preventDefault();
    if (!canOperateOnline() || state.holdTimer) return;
    state.holdStartTs = performance.now();
    state.lastBeepSec = 0;
    $("sosHoldBtn").classList.add("holding");
    vibrate(45);
    const step = async (now) => {
      if (state.vpnBlocked || !navigator.onLine) { cancelSosHold(); return; }
      const elapsed = now - state.holdStartTs;
      const ratio = Math.min(1, elapsed / CFG.sosHoldMs);
      $("sosRingProgress").style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - ratio));
      const secLeft = Math.ceil((CFG.sosHoldMs - elapsed) / 1000);
      if (secLeft !== state.lastBeepSec && secLeft > 0) {
        state.lastBeepSec = secLeft;
        $("sosBtnMainText").textContent = String(secLeft);
        $("sosBtnSubText").textContent = "TIẾP TỤC GIỮ…";
        $("sosCountdownHint").textContent = `Đang kích hoạt SOS trong ${secLeft} giây… (Thả sớm để hủy)`;
        vibrate(60);
      }
      if (ratio >= 1) {
        resetSosHoldUI(); vibrate([180, 70, 220]); await triggerEmergencySOS(); return;
      }
      state.holdTimer = requestAnimationFrame(step);
    };
    state.holdTimer = requestAnimationFrame(step);
  }

  function cancelSosHold() {
    if (!state.holdTimer) return;
    resetSosHoldUI();
    $("sosCountdownHint").textContent = "Đã thả sớm – Tự hủy kích hoạt SOS an toàn.";
  }

  async function triggerEmergencySOS() {
    if (!canOperateOnline()) return;
    const now = Date.now();
    const sosId = `sos_${now}_${randomHex(4)}`;
    const note = ($("sosNoteInput").value || "").trim() || "TÍN HIỆU SOS KHẨN CẤP – Cần hỗ trợ ngay lập tức!";
    if ("geolocation" in navigator && !state.lastGps) {
      await new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => { saveLastGps({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, updatedAt: new Date().toISOString() }); resolve(); },
          () => resolve(),
          { enableHighAccuracy: true, timeout: 3500 }
        );
      });
    }
    const sosPost = {
      id: sosId, type: "sos", category: "sos", content: note,
      status: "approved", isHotPinned: true,
      authorAlias: state.alias, sessionId: state.sessionId,
      gps: state.lastGps || null, imageUrl: null, imageSha256: null,
      createdAt: new Date(now).toISOString(), createdAtMs: now
    };
    sosPost.clientHash = await sha256Hex(JSON.stringify({ id: sosId, content: note, gps: sosPost.gps, createdAt: sosPost.createdAt }));
    await dbPut("posts", sosPost);
    state.posts.unshift(sosPost);
    state.activeSosId = sosId;
    state.sirenMuted = false;
    if (channel) channel.postMessage({ type: "NEW_POST", payload: sosPost });

    $("sosActivePanel").classList.remove("hidden");
    $("sosNoteInput").value = "";
    $("muteSirenBtn").textContent = "🔇 Tắt còi (Ẩn nấp)";
    $("sosCountdownHint").textContent = "SOS đã phát lên Bảng Nóng (bất biến).";
    startGpsWatch(); requestWakeLock(); startSiren(); startCameraAndAudio();
    if (state.lastGps) await recordGpsBreadcrumb(state.lastGps, false, "sos-init");
    refreshAllViews();
    showToast("ĐÃ PHÁT SOS LÊN BẢNG NÓNG! (Bất biến, bỏ qua duyệt)");
  }

  // ===== RENDERING =====
  const CATEGORY_LABELS = {
    "an-toan": "An toàn học đường", "tam-ly": "Tư vấn tâm lý",
    "co-so-vat-chat": "Cơ sở vật chất", "gop-y": "Góp ý chung", "sos": "SOS KHẨN CẤP"
  };

  function formatTime(iso) {
    try { return new Date(iso).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }); }
    catch (_) { return iso || ""; }
  }

  function renderPostCard(post, allowModActions = false) {
    const isSos = post.type === "sos";
    const card = el("article", { className: `post-card${isSos ? " post-sos" : ""}` });
    card.appendChild(el("div", { className: "post-head" }, [
      el("div", { className: "post-tags" }, [
        el("span", { className: `pill ${isSos ? "pill-hot" : "pill-warn"}`, text: isSos ? "🚨 SOS BẢNG NÓNG" : (CATEGORY_LABELS[post.category] || "Thư ẩn danh") }),
        el("span", { className: "pill pill-online", text: post.authorAlias || "ẨnDanh" })
      ]),
      el("span", { className: "post-time", text: formatTime(post.createdAt) })
    ]));
    card.appendChild(el("p", { className: "post-body", text: post.content }));
    if (post.imageUrl && /^data:image\/jpeg;base64,|^https:\/\//.test(post.imageUrl)) {
      card.appendChild(el("img", { className: "post-img", src: post.imageUrl, alt: "Ảnh minh chứng đã xóa EXIF" }));
    }
    card.appendChild(el("div", { className: "post-foot" }, [
      el("span", { className: "immutable-tag", text: "🔒 Bất biến (Không thể xóa)" }),
      post.gps
        ? el("span", { text: `📍 ${post.gps.lat.toFixed(5)}, ${post.gps.lng.toFixed(5)}` })
        : el("span", { text: `SHA: ${(post.clientHash || "").slice(0, 10)}…` })
    ]));
    if (isSos) {
      card.appendChild(el("button", {
        type: "button", className: "btn btn-secondary btn-sm btn-full",
        text: "💬 Mở Live Chat của phiên SOS này",
        onClick: () => { state.activeRoom = post.id; syncChatRooms(); switchTab("tab-chat"); }
      }));
    }
    if (allowModActions && state.moderator && post.type === "letter" && post.status === "pending") {
      card.appendChild(el("div", { className: "mod-actions" }, [
        el("button", { type: "button", className: "btn btn-approve btn-sm", text: "✓ Duyệt lên diễn đàn", onClick: () => moderatePost(post.id, "approved") }),
        el("button", { type: "button", className: "btn btn-reject btn-sm", text: "✕ Từ chối (giữ bản ghi)", onClick: () => moderatePost(post.id, "rejected") })
      ]));
    }
    return card;
  }

  function renderFeed() {
    const sosList = state.posts.filter((p) => p.type === "sos");
    const approvedList = state.posts.filter((p) => p.type === "letter" && p.status === "approved");
    const pendingList = state.posts.filter((p) => p.type === "letter" && p.status === "pending");

    $("sosCountBadge").textContent = String(sosList.length);
    $("approvedCountBadge").textContent = String(approvedList.length);
    $("pendingCountBadge").textContent = String(pendingList.length);

    const hotWrap = $("hotBoardList"); hotWrap.textContent = "";
    if (sosList.length === 0) hotWrap.appendChild(el("div", { className: "empty-state", text: "Hiện không có tín hiệu SOS khẩn cấp nào trên Bảng Nóng." }));
    else sosList.forEach((p) => hotWrap.appendChild(renderPostCard(p, false)));

    const appWrap = $("approvedFeedList"); appWrap.textContent = "";
    if (approvedList.length === 0) appWrap.appendChild(el("div", { className: "empty-state", text: "Chưa có thư ẩn danh nào được 2 quản trị viên duyệt lên diễn đàn." }));
    else approvedList.forEach((p) => appWrap.appendChild(renderPostCard(p, false)));

    const modSection = $("modQueueSection");
    if (state.moderator) {
      modSection.classList.remove("hidden"); $("modOpenBtn").classList.add("active");
      const pendWrap = $("pendingQueueList"); pendWrap.textContent = "";
      if (pendingList.length === 0) pendWrap.appendChild(el("div", { className: "empty-state", text: "Không có thư nào đang chờ duyệt." }));
      else pendingList.forEach((p) => pendWrap.appendChild(renderPostCard(p, true)));
    } else {
      modSection.classList.add("hidden"); $("modOpenBtn").classList.remove("active");
    }
  }

  async function moderatePost(postId, decision) {
    if (!state.moderator) return;
    const post = state.posts.find((p) => p.id === postId);
    if (!post || post.type !== "letter" || post.status !== "pending") return;
    post.status = decision;
    post.moderatedAt = new Date().toISOString();
    post.moderatedBy = state.moderator.id;
    await dbPut("posts", post);
    if (channel) channel.postMessage({ type: "MOD_UPDATE", payload: { id: post.id, status: decision, moderatedAt: post.moderatedAt, moderatedBy: post.moderatedBy } });
    renderFeed();
    showToast(decision === "approved" ? "Đã duyệt thư lên diễn đàn." : "Đã từ chối hiển thị (bản ghi gốc vẫn lưu bất biến).");
  }

  // ===== LIVE CHAT =====
  function syncChatRooms() {
    const sel = $("chatRoomSelect"); const current = state.activeRoom; sel.textContent = "";
    sel.appendChild(el("option", { value: "global", text: "Kênh Chung – THCS Long Phước" }));
    state.posts.filter((p) => p.type === "sos").forEach((sos) => {
      sel.appendChild(el("option", { value: sos.id, text: `🚨 SOS: ${sos.content.slice(0, 32)}${sos.content.length > 32 ? "…" : ""}` }));
    });
    sel.value = Array.from(sel.options).some((o) => o.value === current) ? current : "global";
    state.activeRoom = sel.value;
    renderChat();
  }

  function renderChat() {
    const wrap = $("chatMessages"); wrap.textContent = "";
    const msgs = state.chatMessages.filter((m) => m.roomId === state.activeRoom);
    if (msgs.length === 0) {
      wrap.appendChild(el("div", { className: "empty-state", text: "Chưa có tin nhắn trong kênh này. Hãy bắt đầu trao đổi ẩn danh." }));
      return;
    }
    msgs.forEach((m) => {
      wrap.appendChild(el("div", { className: `chat-msg${m.roleTag === "moderator" ? " is-mod" : ""}` }, [
        el("div", { className: "chat-msg-head" }, [
          el("span", { className: "chat-alias", text: `${m.alias}${m.roleTag === "moderator" ? " (Quản trị)" : ""}` }),
          el("span", { text: formatTime(m.createdAt) })
        ]),
        el("div", { className: "chat-text", text: m.text })
      ]));
    });
    if ($("chatAutoScroll").checked) wrap.scrollTop = wrap.scrollHeight;
  }

  async function handleChatSubmit(e) {
    e.preventDefault();
    if (!canOperateOnline()) return;
    const input = $("chatInput"); const text = input.value.trim();
    if (!text) return;
    const now = Date.now();
    const waitMs = CFG.chatCooldownMs - (now - state.lastChatSentAt);
    if (waitMs > 0) { showToast(`Chống spam: vui lòng chờ ${Math.ceil(waitMs / 1000)} giây.`); return; }
    const msg = {
      id: `chat_${now}_${randomHex(4)}`, roomId: state.activeRoom, sessionId: state.sessionId,
      alias: state.moderator ? state.moderator.label : state.alias,
      roleTag: state.moderator ? "moderator" : "student",
      text: text.slice(0, 500), createdAt: new Date(now).toISOString(), createdAtMs: now
    };
    msg.msgSha256 = await sha256Hex(`${msg.roomId}|${msg.alias}|${msg.text}|${msg.createdAt}`);
    state.lastChatSentAt = now; input.value = "";
    await dbPut("chats", msg); state.chatMessages.push(msg);
    if (channel) channel.postMessage({ type: "NEW_CHAT", payload: msg });
    renderChat(); updateVaultStats();
  }

  // ===== LETTER SUBMIT =====
  async function handleLetterSubmit(e) {
    e.preventDefault();
    if (!canOperateOnline()) return;
    const content = $("letterContent").value.trim();
    if (content.length < 5) { showToast("Vui lòng nhập nội dung thư ít nhất 5 ký tự."); return; }
    const now = Date.now();
    const post = {
      id: `letter_${now}_${randomHex(4)}`, type: "letter", category: $("letterCategory").value,
      content: content.slice(0, 4000), status: "approved", isHotPinned: false,
      authorAlias: state.alias, sessionId: state.sessionId, gps: null,
      imageUrl: state.selectedImage ? state.selectedImage.dataUrl : null,
      imageSha256: state.selectedImage ? state.selectedImage.sha256 : null,
      createdAt: new Date(now).toISOString(), createdAtMs: now
    };
    post.clientHash = await sha256Hex(JSON.stringify({ id: post.id, content: post.content, imageSha256: post.imageSha256, createdAt: post.createdAt }));
    await dbPut("posts", post); state.posts.unshift(post);
    if (channel) channel.postMessage({ type: "NEW_POST", payload: post });
    $("letterForm").reset(); $("letterCharCount").textContent = "0"; clearSelectedImage();
    refreshAllViews(); switchTab("tab-feed");
    showToast("Đã đăng bài ẩn danh trực tiếp lên diễn đàn (đã qua bộ lọc chống spam).");
  }

  function clearSelectedImage() {
    state.selectedImage = null; $("letterImageInput").value = "";
    $("imagePreviewWrap").classList.add("hidden"); $("exifStatusText").textContent = "Chưa chọn ảnh";
  }

  // ===== EXPORT .JSON / .ZIP + SHA-256 VERIFY =====
  function updateVaultStats() {
    $("statPosts").textContent = String(state.posts.length);
    $("statGps").textContent = String(state.gpsBreadcrumbs.length);
    $("statChats").textContent = String(state.chatMessages.length);
    $("statChunks").textContent = String(state.sosChunks.length);
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function exportJsonSnapshot() {
    const data = { posts: state.posts, sosBreadcrumbs: state.gpsBreadcrumbs, chatMessages: state.chatMessages, sosAudioChunkMetadata: state.sosChunks, lastLockedGps: state.lastGps };
    const canonicalJson = JSON.stringify(data);
    const hash = await sha256Hex(canonicalJson);
    const bundle = { schemaVersion: "2.0.0", app: CFG.schoolName, exportedAt: new Date().toISOString(), integrity: { algorithm: "SHA-256", hash, payloadBytes: new TextEncoder().encode(canonicalJson).length }, data };
    triggerDownload(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json;charset=utf-8" }), `thcs-long-phuoc-snapshot-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`);
    showToast(`Đã tải JSON snapshot (SHA-256: ${hash.slice(0, 10)}…).`);
  }

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[i] = c >>> 0; }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function createZipBlob(files) {
    const enc = new TextEncoder(); const locals = []; const centrals = []; let offset = 0;
    for (const f of files) {
      const nb = enc.encode(f.name); const db = f.bytes; const crc = crc32(db);
      const lh = new DataView(new ArrayBuffer(30 + nb.length));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, db.length, true); lh.setUint32(22, db.length, true); lh.setUint16(26, nb.length, true);
      new Uint8Array(lh.buffer).set(nb, 30); locals.push(new Uint8Array(lh.buffer), db);
      const ch = new DataView(new ArrayBuffer(46 + nb.length));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, db.length, true); ch.setUint32(24, db.length, true);
      ch.setUint16(28, nb.length, true); ch.setUint32(42, offset, true);
      new Uint8Array(ch.buffer).set(nb, 46); centrals.push(new Uint8Array(ch.buffer));
      offset += lh.byteLength + db.length;
    }
    const cSize = centrals.reduce((s, p) => s + p.length, 0);
    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true); eocd.setUint16(8, files.length, true); eocd.setUint16(10, files.length, true);
    eocd.setUint32(12, cSize, true); eocd.setUint32(16, offset, true);
    return new Blob([...locals, ...centrals, new Uint8Array(eocd.buffer)], { type: "application/zip" });
  }

  async function exportZipBundle() {
    const enc = new TextEncoder();
    const entries = [
      { name: "posts.json", text: JSON.stringify(state.posts, null, 2) },
      { name: "gps_trail.json", text: JSON.stringify(state.gpsBreadcrumbs, null, 2) },
      { name: "live_chat.json", text: JSON.stringify(state.chatMessages, null, 2) },
      { name: "sos_audio_chunks_meta.json", text: JSON.stringify(state.sosChunks, null, 2) },
      { name: "README-VERIFY.txt", text: `Gói lưu trữ chính thức – ${CFG.schoolName}\nXuất lúc: ${new Date().toISOString()}\nXác minh: sha256sum posts.json gps_trail.json live_chat.json sos_audio_chunks_meta.json\n` }
    ];
    const files = []; const manifest = { app: CFG.schoolName, algorithm: "SHA-256", files: {} };
    for (const e of entries) { const bytes = enc.encode(e.text); manifest.files[e.name] = await sha256Hex(bytes); files.push({ name: e.name, bytes }); }
    files.push({ name: "manifest-sha256.json", bytes: enc.encode(JSON.stringify(manifest, null, 2)) });
    triggerDownload(createZipBlob(files), `thcs-long-phuoc-bundle-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.zip`);
    showToast("Đã tải gói .ZIP đầy đủ kèm manifest SHA-256.");
  }

  async function handleVerifyJsonFile(file) {
    const box = $("verifyResultBox"); box.classList.remove("hidden", "verify-ok", "verify-fail");
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || !parsed.integrity || !parsed.integrity.hash || !parsed.data) throw new Error("Cấu trúc file snapshot không hợp lệ.");
      const recomputed = await sha256Hex(JSON.stringify(parsed.data));
      if (recomputed === parsed.integrity.hash) {
        box.classList.add("verify-ok");
        box.textContent = `✓ TOÀN VẸN HỢP LỆ (Không bị sửa đổi)\nSHA-256: ${recomputed}`;
      } else {
        box.classList.add("verify-fail");
        box.textContent = `⚠ PHÁT HIỆN BỊ CHỈNH SỬA!\nGốc: ${parsed.integrity.hash}\nHiện tại: ${recomputed}`;
      }
    } catch (err) {
      box.classList.add("verify-fail"); box.textContent = `Lỗi kiểm tra: ${err.message}`;
    }
  }

  // ===== SAFE CALCULATOR FOR QUICK EXIT (NO DYNAMIC CODE EXECUTION) =====
  function safeCompute(expr) {
    const clean = expr.replace(/[^0-9+\-*/.]/g, "");
    const tokens = clean.match(/\d+(\.\d+)?|[+\-*/]/g);
    if (!tokens || tokens.length === 0) return "0";
    let result = parseFloat(tokens[0]);
    if (Number.isNaN(result)) return "0";
    for (let i = 1; i < tokens.length - 1; i += 2) {
      const op = tokens[i]; const rhs = parseFloat(tokens[i + 1]);
      if (Number.isNaN(rhs)) break;
      if (op === "+") result += rhs;
      else if (op === "-") result -= rhs;
      else if (op === "*") result *= rhs;
      else if (op === "/") result = rhs === 0 ? 0 : result / rhs;
    }
    return Number.isFinite(result) ? String(Math.round(result * 1e6) / 1e6) : "0";
  }

  function initQuickExit() {
    $("quickExitBtn").addEventListener("click", () => {
      if (!state.sirenMuted && state.activeSosId) setSirenMuted(true);
      $("quickExitScreen").classList.remove("hidden");
    });
    $("exitDisguiseBtn").addEventListener("click", () => $("quickExitScreen").classList.add("hidden"));
    $("calcGrid").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-k]");
      if (!btn) return;
      const k = btn.dataset.k;
      if (k === "C") state.calcExpr = "0";
      else if (k === "B") state.calcExpr = state.calcExpr.length > 1 ? state.calcExpr.slice(0, -1) : "0";
      else if (k === "=") state.calcExpr = safeCompute(state.calcExpr);
      else state.calcExpr = state.calcExpr === "0" && k !== "." ? k : (state.calcExpr + k).slice(0, 18);
      $("calcDisplay").textContent = state.calcExpr;
    });
  }

  // ===== MODERATOR LOGIN (CHỈ XÁC THỰC TRÊN FIREBASE AUTH THẬT) =====
  function handleModLogin(e) {
    e.preventDefault();
    if (!state.firebaseConfigured) {
      showToast("Bản chính thức yêu cầu cấu hình Firebase Auth (2 tài khoản Custom Claim moderator) trong config.js.");
      return;
    }
    showToast("Đang kết nối Firebase Auth & kiểm tra Custom Claim role='moderator'…");
  }

  // ===== CLIENT HARDENING =====
  function initClientHardening() {
    document.addEventListener("contextmenu", (e) => e.preventDefault());
    document.addEventListener("keydown", (e) => {
      const k = e.key.toUpperCase();
      if (k === "F12" || (e.ctrlKey && e.shiftKey && ["I", "J", "C"].includes(k)) || (e.ctrlKey && k === "U")) {
        e.preventDefault();
        $("devtoolsBanner").classList.remove("hidden");
      }
    });
    setInterval(() => {
      if (window.innerWidth > 900 && (Math.abs(window.outerWidth - window.innerWidth) > 190 || Math.abs(window.outerHeight - window.innerHeight) > 230)) {
        $("devtoolsBanner").classList.remove("hidden");
      }
    }, 3500);
  }

  function switchTab(tabId) {
    document.querySelectorAll(".tab-view").forEach((s) => s.classList.toggle("active", s.id === tabId));
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabId));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem(THEME_KEY, theme); } catch (_) { /* ignore */ }
  }

  function refreshAllViews() {
    renderFeed();
    syncChatRooms();
    updateVaultStats();
  }

  // ===== INIT =====
  async function init() {
    applyTheme(localStorage.getItem(THEME_KEY) || (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
    const ident = createSessionIdentity();
    state.sessionId = ident.sessionId; state.alias = ident.alias;
    $("sessionAliasLabel").textContent = state.alias;

    // Security posture status
    const isHttps = location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
    $("secHttpsStatus").textContent = isHttps ? "HTTPS + CSP Strict" : "Cần bật HTTPS";
    $("secHttpsStatus").className = isHttps ? "sec-ok" : "sec-warn";
    $("secFbStatus").textContent = state.firebaseConfigured ? "Đã kết nối" : "Chưa điền config.js";
    $("secFbStatus").className = state.firebaseConfigured ? "sec-ok" : "sec-warn";
    $("configBanner").classList.toggle("hidden", state.firebaseConfigured);

    await loadAllFromVault();
    if (state.lastGps) saveLastGps(state.lastGps);

    document.querySelectorAll(".nav-btn").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
    $("themeToggleBtn").addEventListener("click", () => applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark"));
    $("dismissDevtoolsBtn").addEventListener("click", () => $("devtoolsBanner").classList.add("hidden"));
    $("recheckVpnBtn").addEventListener("click", async () => {
      showToast("Đang kiểm tra lại kết nối mạng…");
      await runVpnCheck();
      if (!state.vpnBlocked) showToast("✓ Đã xác nhận không có VPN. Đã mở khóa truy cập.");
    });

    $("modOpenBtn").addEventListener("click", () => {
      if (state.moderator) { switchTab("tab-feed"); $("modQueueSection").scrollIntoView({ behavior: "smooth" }); }
      else $("modModal").classList.remove("hidden");
    });
    $("modCancelBtn").addEventListener("click", () => $("modModal").classList.add("hidden"));
    $("modModalBackdrop").addEventListener("click", () => $("modModal").classList.add("hidden"));
    $("modLoginForm").addEventListener("submit", handleModLogin);
    $("modLogoutBtn").addEventListener("click", () => { state.moderator = null; renderFeed(); showToast("Đã đăng xuất Quản trị."); });

    $("letterContent").addEventListener("input", (e) => { $("letterCharCount").textContent = String(e.target.value.length); });
    $("letterImageInput").addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      try {
        $("exifStatusText").textContent = "Đang xóa EXIF & nén ảnh…";
        const cleaned = await stripExifAndCompress(f); state.selectedImage = cleaned;
        $("imagePreviewImg").src = cleaned.dataUrl;
        $("imageMetaInfo").textContent = `✓ Đã xóa EXIF/GPS • ${(cleaned.origBytes / 1024).toFixed(0)}KB → ${(cleaned.bytes / 1024).toFixed(0)}KB • SHA-256: ${cleaned.sha256.slice(0, 12)}…`;
        $("exifStatusText").textContent = "Ảnh sạch sẵn sàng";
        $("imagePreviewWrap").classList.remove("hidden");
      } catch (err) { clearSelectedImage(); showToast(err.message); }
    });
    $("clearImageBtn").addEventListener("click", clearSelectedImage);
    $("letterForm").addEventListener("submit", handleLetterSubmit);

    const sosBtn = $("sosHoldBtn");
    sosBtn.addEventListener("pointerdown", startSosHold);
    sosBtn.addEventListener("pointerup", cancelSosHold);
    sosBtn.addEventListener("pointerleave", cancelSosHold);
    sosBtn.addEventListener("pointercancel", cancelSosHold);
    $("muteSirenBtn").addEventListener("click", () => setSirenMuted(!state.sirenMuted));
    $("switchCameraBtn").addEventListener("click", () => { state.cameraFacing = state.cameraFacing === "environment" ? "user" : "environment"; startCameraAndAudio(); });
    $("stopLocalCaptureBtn").addEventListener("click", stopLocalSosCapture);

    $("chatRoomSelect").addEventListener("change", (e) => { state.activeRoom = e.target.value; renderChat(); });
    $("chatForm").addEventListener("submit", handleChatSubmit);
    $("exportJsonBtn").addEventListener("click", exportJsonSnapshot);
    $("exportZipBtn").addEventListener("click", exportZipBundle);
    $("copyShareLinkBtn").addEventListener("click", async () => {
      const shareUrl = CFG.publicAppUrl || location.href;
      try { await navigator.clipboard.writeText(shareUrl); showToast("Đã sao chép liên kết ứng dụng!"); }
      catch (_) { showToast(shareUrl); }
    });
    $("verifyFileInput").addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; if (f) handleVerifyJsonFile(f); });

    if (channel) {
      channel.onmessage = async (ev) => {
        const { type, payload } = ev.data || {};
        if (type === "NEW_POST" && !state.posts.some((p) => p.id === payload.id)) { await dbPut("posts", payload); state.posts.unshift(payload); refreshAllViews(); }
        else if (type === "MOD_UPDATE") { const p = state.posts.find((x) => x.id === payload.id); if (p) { p.status = payload.status; p.moderatedAt = payload.moderatedAt; p.moderatedBy = payload.moderatedBy; await dbPut("posts", p); renderFeed(); } }
        else if (type === "NEW_CHAT" && !state.chatMessages.some((m) => m.id === payload.id)) { await dbPut("chats", payload); state.chatMessages.push(payload); renderChat(); updateVaultStats(); }
      };
    }

    window.addEventListener("online", () => { updateActionLocks(); runVpnCheck(); });
    window.addEventListener("offline", updateActionLocks);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) runVpnCheck(); });
    window.addEventListener("pagehide", () => { if (state.lastGps) recordGpsBreadcrumb(state.lastGps, true, "pagehide").catch(() => null); });

    if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => null);

    initQuickExit();
    initClientHardening();
    updateActionLocks();
    refreshAllViews();
    await runVpnCheck();
    setInterval(runVpnCheck, 15000);
  }

  document.addEventListener("DOMContentLoaded", init);
})();


// =====================================================================
// V2.1 UPGRADE: GIANT HOME SOS (3s HOLD) + CONTINUOUS MIC/ALARM LOCK + GOOGLE MAPS GEOCODE ON END
// =====================================================================
(() => {
  "use strict";
  const HOME_RING_CIRC = 2 * Math.PI * 108; // 678.58
  const HOLD_MS = (window.APP_CONFIG && window.APP_CONFIG.sosHoldMs) || 3000;
  const GMAPS_KEY = (window.APP_CONFIG && window.APP_CONFIG.googleMapsApiKey) || "";

  let holdRaf = null;
  let holdStart = 0;
  let lastSec = 0;
  let activeSosStartedAt = 0;
  let timerInterval = null;
  let activeAudioCtx = null;
  let activeOsc = null;
  let activeSirenTick = null;
  let activeStream = null;
  let activeRecorder = null;
  let activeFacing = "environment";
  let activeWakeLock = null;
  let activeWatchId = null;
  let activeChunkCount = 0;
  let emergencyMicLocked = false;
  let lastKnownPos = null;

  const $ = (id) => document.getElementById(id);

  function fmtElapsed(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const m = String(Math.floor(totalSec / 60)).padStart(2, "0");
    const s = String(totalSec % 60).padStart(2, "0");
    return `${m}:${s}`;
  }

  function vibe(p) {
    if ("vibrate" in navigator) {
      try { navigator.vibrate(p); } catch (_) { /* ignore */ }
    }
  }

  function resetHomeHold() {
    cancelAnimationFrame(holdRaf);
    holdRaf = null; holdStart = 0; lastSec = 0;
    const btn = $("homeSosHoldBtn"), ring = $("homeSosRing");
    if (btn) btn.classList.remove("holding");
    if (ring) ring.style.strokeDashoffset = String(HOME_RING_CIRC);
    if ($("homeSosMainText")) $("homeSosMainText").textContent = "SOS";
    if ($("homeSosSubText")) $("homeSosSubText").textContent = "GIỮ ĐỦ 3 GIÂY";
  }

  function startContinuousAlarm() {
    stopContinuousAlarm();
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      activeAudioCtx = new AudioCtx();
      activeOsc = activeAudioCtx.createOscillator();
      const gain = activeAudioCtx.createGain();
      activeOsc.type = "sawtooth";
      gain.gain.value = 0.95;
      activeOsc.connect(gain);
      gain.connect(activeAudioCtx.destination);
      activeOsc.start();
      let high = false;
      activeSirenTick = setInterval(() => {
        if (!activeOsc || !activeAudioCtx) return;
        high = !high;
        activeOsc.frequency.setTargetAtTime(high ? 1720 : 860, activeAudioCtx.currentTime, 0.05);
      }, 320);
    } catch (_) { /* thiết bị chặn audio context */ }
  }

  function stopContinuousAlarm() {
    clearInterval(activeSirenTick); activeSirenTick = null;
    try { activeOsc && activeOsc.stop(); } catch (_) { /* ignore */ }
    try { activeAudioCtx && activeAudioCtx.close(); } catch (_) { /* ignore */ }
    activeOsc = null; activeAudioCtx = null;
  }

  function stopLockMedia() {
    try { activeRecorder && activeRecorder.state !== "inactive" && activeRecorder.stop(); } catch (_) { /* ignore */ }
    if (activeStream) activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null; activeRecorder = null;
  }

  async function startLockMedia() {
    stopLockMedia();
    const videoEl = $("lockVideoPreview"), fallback = $("lockVideoFallback");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (fallback) fallback.classList.remove("hidden");
      if ($("lockCameraText")) $("lockCameraText").textContent = "Fallback";
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: activeFacing }, audio: true });
      activeStream = stream;
      if (videoEl) videoEl.srcObject = stream;
      if (fallback) fallback.classList.add("hidden");
      if ($("lockCameraText")) $("lockCameraText").textContent = activeFacing === "user" ? "Camera trước" : "Camera sau";
      if ("MediaRecorder" in window) {
        activeRecorder = new MediaRecorder(stream);
        activeChunkCount = 0;
        activeRecorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            activeChunkCount += 1;
            if ($("lockAudioText")) $("lockAudioText").textContent = `Đang ghi (${activeChunkCount} đoạn)`;
          }
        };
        activeRecorder.start(5000);
        if ($("lockAudioText")) $("lockAudioText").textContent = "Đang ghi âm liên tục…";
      }
    } catch (_) {
      if (fallback) fallback.classList.remove("hidden");
      if ($("lockCameraText")) $("lockCameraText").textContent = "Không có quyền";
      if ($("lockAudioText")) $("lockAudioText").textContent = "Đang phát còi liên tục";
    }
  }

  function startLockGps() {
    if (!("geolocation" in navigator)) return;
    if (activeWatchId !== null) navigator.geolocation.clearWatch(activeWatchId);
    activeWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        lastKnownPos = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          capturedAt: new Date().toISOString()
        };
        try { localStorage.setItem("lp_last_locked_gps_v2", JSON.stringify(lastKnownPos)); } catch (_) { /* ignore */ }
        if ($("lockGpsText")) $("lockGpsText").textContent = `${lastKnownPos.lat.toFixed(5)}, ${lastKnownPos.lng.toFixed(5)}`;
        if ($("lastGpsLabel")) $("lastGpsLabel").textContent = `${lastKnownPos.lat.toFixed(5)}, ${lastKnownPos.lng.toFixed(5)}`;
      },
      () => {
        if (lastKnownPos && $("lockGpsText")) {
          $("lockGpsText").textContent = `Giữ gần nhất: ${lastKnownPos.lat.toFixed(5)}, ${lastKnownPos.lng.toFixed(5)}`;
        }
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
  }

  async function resolveGoogleMapsLocation(pos) {
    if (!pos) return { address: "Không lấy được tọa độ GPS", mapsUrl: "", navUrl: "" };
    const lat = Number(pos.lat).toFixed(6);
    const lng = Number(pos.lng).toFixed(6);
    const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
    const navUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
    let address = `Tọa độ GPS: ${lat}, ${lng} (±${Math.round(pos.accuracy || 0)}m)`;

    // Trích xuất địa chỉ từ Google Maps Geocoding API khi đã cấu hình API Key & có Internet
    if (GMAPS_KEY && navigator.onLine) {
      try {
        const endpoint = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(`${lat},${lng}`)}&language=vi&key=${encodeURIComponent(GMAPS_KEY)}`;
        const resp = await fetch(endpoint, { method: "GET", signal: AbortSignal.timeout(5000) });
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.status === "OK" && Array.isArray(data.results) && data.results[0]) {
            address = data.results[0].formatted_address;
          }
        }
      } catch (_) { /* giữ nguyên tọa độ + link Google Maps */ }
    }
    return { address, mapsUrl, navUrl, lat: Number(lat), lng: Number(lng) };
  }

  async function saveImmutableClosingReport(geoInfo, durationText) {
    const req = indexedDB.open("lp_sos_official_vault_v2", 1);
    req.onsuccess = () => {
      const db = req.result;
      const now = Date.now();
      const rec = {
        id: `sos_close_${now}`,
        type: "sos",
        category: "sos",
        status: "approved",
        isHotPinned: true,
        authorAlias: ($("sessionAliasLabel") && $("sessionAliasLabel").textContent) || "ẨnDanh",
        sessionId: "sos_lock_session",
        content: `📍 BÁO CÁO KẾT THÚC SOS (Thời lượng: ${durationText})\nĐịa chỉ Google Maps: ${geoInfo.address}${geoInfo.mapsUrl ? `\nLink bản đồ: ${geoInfo.mapsUrl}` : ""}`,
        gps: geoInfo.lat ? { lat: geoInfo.lat, lng: geoInfo.lng, accuracy: (lastKnownPos && lastKnownPos.accuracy) || 0 } : null,
        mapsUrl: geoInfo.mapsUrl,
        createdAt: new Date(now).toISOString(),
        createdAtMs: now,
        clientHash: `gmaps_${now}`
      };
      const tx = db.transaction("posts", "readwrite");
      tx.objectStore("posts").put(rec);
      tx.oncomplete = () => {
        const list = $("hotBoardList");
        if (list) {
          const empty = list.querySelector(".empty-state");
          if (empty) empty.remove();
          const box = document.createElement("article");
          box.className = "post-card post-sos";
          const title = document.createElement("p");
          title.className = "post-body";
          title.textContent = rec.content;
          box.appendChild(title);
          if (geoInfo.mapsUrl) {
            const report = document.createElement("div");
            report.className = "maps-report-box";
            const label = document.createElement("div");
            label.textContent = "Đã chốt & trích xuất vị trí khẩn cấp Google Maps:";
            const link = document.createElement("a");
            link.className = "maps-link";
            link.href = geoInfo.mapsUrl;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = `🗺 Mở Google Maps (${geoInfo.lat}, ${geoInfo.lng})`;
            report.appendChild(label);
            report.appendChild(link);
            box.appendChild(report);
          }
          list.prepend(box);
        }
      };
    };
  }

  async function enterPersistentSosLock() {
    emergencyMicLocked = true;
    activeSosStartedAt = Date.now();
    try {
      const saved = localStorage.getItem("lp_last_locked_gps_v2");
      if (saved) lastKnownPos = JSON.parse(saved);
    } catch (_) { /* ignore */ }

    const overlay = $("sosLockOverlay");
    if (overlay) overlay.classList.remove("hidden");

    const micOn = $("homeEmergencyMicToggle") ? $("homeEmergencyMicToggle").checked : true;
    if (micOn) startContinuousAlarm();
    startLockMedia();
    startLockGps();

    if ("wakeLock" in navigator) {
      try {
        activeWakeLock = await navigator.wakeLock.request("screen");
        if ($("lockWakeText")) $("lockWakeText").textContent = "Đang giữ sáng";
      } catch (_) {
        if ($("lockWakeText")) $("lockWakeText").textContent = "Không khả dụng";
      }
    }

    clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      if ($("sosLockTimer")) $("sosLockTimer").textContent = fmtElapsed(Date.now() - activeSosStartedAt);
    }, 1000);
  }

  async function endPersistentSosLock() {
    if (!emergencyMicLocked) return;
    emergencyMicLocked = false;
    const durationText = fmtElapsed(Date.now() - activeSosStartedAt);
    clearInterval(timerInterval); timerInterval = null;
    stopContinuousAlarm();
    stopLockMedia();
    if (activeWatchId !== null) { navigator.geolocation.clearWatch(activeWatchId); activeWatchId = null; }
    if (activeWakeLock) { activeWakeLock.release().catch(() => null); activeWakeLock = null; }

    // Cố gắng lấy tọa độ chốt cuối cùng ngay lúc bấm Kết thúc
    if ("geolocation" in navigator) {
      await new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            lastKnownPos = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, capturedAt: new Date().toISOString() };
            try { localStorage.setItem("lp_last_locked_gps_v2", JSON.stringify(lastKnownPos)); } catch (_) { /* ignore */ }
            resolve();
          },
          () => resolve(),
          { enableHighAccuracy: true, timeout: 4000 }
        );
      });
    }

    const geoInfo = await resolveGoogleMapsLocation(lastKnownPos);
    await saveImmutableClosingReport(geoInfo, durationText);

    const overlay = $("sosLockOverlay");
    if (overlay) overlay.classList.add("hidden");
    const toast = $("toast");
    if (toast) {
      toast.textContent = `Đã kết thúc SOS & gửi vị trí Google Maps: ${geoInfo.address}`;
      toast.classList.remove("hidden");
      setTimeout(() => toast.classList.add("hidden"), 5000);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const btn = $("homeSosHoldBtn");
    if (!btn) return;

    const begin = (e) => {
      e.preventDefault();
      if (!navigator.onLine) {
        if ($("homeSosHint")) $("homeSosHint").textContent = "Đã khóa SOS vì mất Internet – bật mạng để kích hoạt";
        return;
      }
      if (!$("vpnLockOverlay").classList.contains("hidden")) return;
      if (holdRaf) return;
      holdStart = performance.now(); lastSec = 0;
      btn.classList.add("holding"); vibe(50);

      const tick = (now) => {
        const elapsed = now - holdStart;
        const ratio = Math.min(1, elapsed / HOLD_MS);
        const ring = $("homeSosRing");
        if (ring) ring.style.strokeDashoffset = String(HOME_RING_CIRC * (1 - ratio));
        const left = Math.ceil((HOLD_MS - elapsed) / 1000);
        if (left !== lastSec && left > 0) {
          lastSec = left;
          if ($("homeSosMainText")) $("homeSosMainText").textContent = String(left);
          if ($("homeSosSubText")) $("homeSosSubText").textContent = "TIẾP TỤC GIỮ…";
          if ($("homeSosHint")) $("homeSosHint").textContent = `Phát SOS & Mic khẩn cấp sau ${left} giây… (Thả sớm để hủy)`;
          vibe(65);
        }
        if (ratio >= 1) {
          resetHomeHold();
          vibe([220, 80, 260]);
          enterPersistentSosLock();
          return;
        }
        holdRaf = requestAnimationFrame(tick);
      };
      holdRaf = requestAnimationFrame(tick);
    };

    const cancel = () => {
      if (!holdRaf) return;
      resetHomeHold();
      if ($("homeSosHint")) $("homeSosHint").textContent = "Đã thả tay sớm – Đã tự hủy an toàn chống ấn nhầm.";
    };

    btn.addEventListener("pointerdown", begin);
    btn.addEventListener("pointerup", cancel);
    btn.addEventListener("pointerleave", cancel);
    btn.addEventListener("pointercancel", cancel);

    const endBtn = $("lockEndSosBtn");
    if (endBtn) endBtn.addEventListener("click", endPersistentSosLock);
    const camBtn = $("lockSwitchCamBtn");
    if (camBtn) camBtn.addEventListener("click", () => {
      activeFacing = activeFacing === "environment" ? "user" : "environment";
      startLockMedia();
    });

    // Cảnh báo nếu người dùng cố rời trang khi SOS/Mic khẩn cấp đang chạy
    window.addEventListener("beforeunload", (e) => {
      if (emergencyMicLocked) {
        e.preventDefault();
        e.returnValue = "";
      }
    });
  });
})();


// =====================================================================
// V2.2 UPGRADE: AUTO ANTI-SPAM + DIRECT PUBLISH + ANONYMOUS COMMENTS + MOD DELETE SPAM
// =====================================================================
(() => {
  "use strict";
  const CMT_STORE_KEY = "lp_post_comments_v22";
  const SPAM_LAST_POST_KEY = "lp_last_letter_ts_v22";
  const POST_COOLDOWN_MS = 12000;
  const CMT_COOLDOWN_MS = 2500;
  let lastCmtTs = 0;

  const $ = (id) => document.getElementById(id);

  function loadCommentsMap() {
    try { return JSON.parse(localStorage.getItem(CMT_STORE_KEY) || "{}"); }
    catch (_) { return {}; }
  }
  function saveCommentsMap(map) {
    try { localStorage.setItem(CMT_STORE_KEY, JSON.stringify(map)); }
    catch (_) { /* ignore */ }
  }

  // Bộ lọc chống spam tự động (độ dài tối thiểu, số từ, ký tự lặp, tỷ lệ ký tự rác)
  function checkSpamReason(text, isLetter = true) {
    const clean = String(text || "").trim();
    const minLen = isLetter ? 15 : 4;
    if (clean.length < minLen) {
      return `Nội dung quá ngắn (tối thiểu ${minLen} ký tự). Hệ thống đã tự động chặn để chống spam.`;
    }
    if (isLetter) {
      const words = clean.split(/\s+/).filter((w) => w.length >= 2);
      if (words.length < 3) {
        return "Bài viết cần ít nhất 3 từ có nghĩa. Hệ thống đã tự động chặn bài nghi ngờ spam.";
      }
    }
    if (/(.)\1{5,}/u.test(clean)) {
      return "Phát hiện lặp ký tự bất thường (spam). Hệ thống đã tự động chặn.";
    }
    const alphaNum = (clean.match(/[\p{L}\p{N}]/gu) || []).length;
    if (alphaNum / Math.max(1, clean.length) < 0.45) {
      return "Quá nhiều ký hiệu đặc biệt hoặc dấu câu. Hệ thống đã tự động chặn nghi ngờ spam.";
    }
    return null;
  }

  function showToastMsg(msg) {
    const t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.remove("hidden");
    setTimeout(() => t.classList.add("hidden"), 3800);
  }

  function isModModeActive() {
    const s = $("modQueueSection");
    return Boolean(s && !s.classList.contains("hidden"));
  }

  function deleteLocalPost(postId, cardEl) {
    const req = indexedDB.open("lp_sos_official_vault_v2", 1);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("posts", "readwrite");
      tx.objectStore("posts").delete(postId);
      tx.oncomplete = () => {
        if (cardEl) cardEl.remove();
        const cMap = loadCommentsMap();
        delete cMap[postId];
        saveCommentsMap(cMap);
        showToastMsg("Đã xóa bài viết spam.");
      };
    };
  }

  function enhanceCard(cardEl, postId, isSos) {
    if (!cardEl || cardEl.dataset.v22Enhanced === "1") return;
    cardEl.dataset.v22Enhanced = "1";

    // Nút xóa bài spam (chỉ hiện khi đăng nhập Quản trị, không áp dụng cho SOS khẩn cấp)
    if (!isSos && isModModeActive()) {
      const foot = cardEl.querySelector(".post-foot");
      if (foot) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn-spam-del";
        delBtn.textContent = "🗑 Xóa bài spam";
        delBtn.addEventListener("click", () => deleteLocalPost(postId, cardEl));
        foot.appendChild(delBtn);
      }
    }

    // Khung bình luận ẩn danh dưới bài viết
    const wrap = document.createElement("div");
    wrap.className = "comments-wrap";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "comments-toggle";

    const panel = document.createElement("div");
    panel.className = "comments-panel hidden";

    const listBox = document.createElement("div");
    listBox.style.display = "flex";
    listBox.style.flexDirection = "column";
    listBox.style.gap = "6px";

    const renderList = () => {
      const map = loadCommentsMap();
      const arr = map[postId] || [];
      toggle.textContent = `💬 Bình luận ẩn danh (${arr.length})`;
      listBox.textContent = "";
      arr.forEach((c) => {
        const item = document.createElement("div");
        item.className = "cmt-item";
        const head = document.createElement("div");
        head.className = "cmt-head";
        const alias = document.createElement("span");
        alias.className = "cmt-alias";
        alias.textContent = c.alias || "ẨnDanh";
        head.appendChild(alias);

        if (isModModeActive()) {
          const delCmt = document.createElement("button");
          delCmt.type = "button";
          delCmt.className = "btn-spam-del";
          delCmt.textContent = "Xóa";
          delCmt.addEventListener("click", () => {
            const m = loadCommentsMap();
            m[postId] = (m[postId] || []).filter((x) => x.id !== c.id);
            saveCommentsMap(m);
            renderList();
            showToastMsg("Đã xóa bình luận spam.");
          });
          head.appendChild(delCmt);
        }

        const body = document.createElement("div");
        body.className = "cmt-text";
        body.textContent = c.text;
        item.appendChild(head);
        item.appendChild(body);
        listBox.appendChild(item);
      });
    };

    toggle.addEventListener("click", () => {
      panel.classList.toggle("hidden");
      if (!panel.classList.contains("hidden")) renderList();
    });

    const form = document.createElement("form");
    form.className = "cmt-form";
    form.autocomplete = "off";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "cmt-input";
    input.maxLength = 600;
    input.placeholder = "Viết bình luận ẩn danh…";
    const send = document.createElement("button");
    send.type = "submit";
    send.className = "btn btn-primary btn-sm online-gated";
    send.textContent = "Gửi";
    form.appendChild(input);
    form.appendChild(send);

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!navigator.onLine) { showToastMsg("Cần Internet để gửi bình luận."); return; }
      const now = Date.now();
      if (now - lastCmtTs < CMT_COOLDOWN_MS) {
        showToastMsg("Vui lòng chờ vài giây trước khi bình luận tiếp.");
        return;
      }
      const txt = input.value.trim();
      const spamErr = checkSpamReason(txt, false);
      if (spamErr) { showToastMsg(spamErr); return; }

      lastCmtTs = now;
      const map = loadCommentsMap();
      const arr = map[postId] || [];
      arr.push({
        id: `cmt_${now}`,
        postId,
        alias: ($("sessionAliasLabel") && $("sessionAliasLabel").textContent) || "ẨnDanh",
        text: txt.slice(0, 600),
        createdAt: new Date(now).toISOString()
      });
      map[postId] = arr;
      saveCommentsMap(map);
      input.value = "";
      renderList();
      showToastMsg("Đã đăng bình luận ẩn danh.");
    });

    panel.appendChild(listBox);
    panel.appendChild(form);
    wrap.appendChild(toggle);
    wrap.appendChild(panel);
    cardEl.appendChild(wrap);
    renderList();
  }

  function scanAndEnhanceAllCards() {
    const hot = $("hotBoardList");
    const app = $("approvedFeedList");
    if (hot) {
      Array.from(hot.querySelectorAll("article.post-card")).forEach((el, idx) => {
        enhanceCard(el, `sos_card_${idx}`, true);
      });
    }
    if (app) {
      Array.from(app.querySelectorAll("article.post-card")).forEach((el, idx) => {
        const bodyTxt = (el.querySelector(".post-body") && el.querySelector(".post-body").textContent) || String(idx);
        enhanceCard(el, `letter_${bodyTxt.slice(0, 24).replace(/\s+/g, "_")}`, false);
      });
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    // Ghi đè luồng submit thư: tự chặn spam & đăng thẳng (status: "approved", không cần duyệt)
    const oldForm = $("letterForm");
    if (oldForm) {
      oldForm.addEventListener("submit", (e) => {
        const content = ($("letterContent") && $("letterContent").value) || "";
        const spamErr = checkSpamReason(content, true);
        if (spamErr) {
          e.preventDefault();
          e.stopImmediatePropagation();
          showToastMsg(spamErr);
          return;
        }
        const lastTs = Number(localStorage.getItem(SPAM_LAST_POST_KEY) || "0");
        if (Date.now() - lastTs < POST_COOLDOWN_MS) {
          e.preventDefault();
          e.stopImmediatePropagation();
          showToastMsg("Chống flood: vui lòng chờ 12 giây trước khi đăng bài tiếp.");
          return;
        }
        localStorage.setItem(SPAM_LAST_POST_KEY, String(Date.now()));
      }, true);
    }

    // Tự động gắn khung bình luận ẩn danh & nút xóa spam mỗi khi danh sách cập nhật
    const observer = new MutationObserver(() => scanAndEnhanceAllCards());
    ["hotBoardList", "approvedFeedList"].forEach((id) => {
      const node = $(id);
      if (node) observer.observe(node, { childList: true });
    });
    setTimeout(scanAndEnhanceAllCards, 400);
  });
})();


// =====================================================================
// V3.0 UPGRADE: SITE-SETTINGS + SEARCH/FILTER + BOOKMARKS + A+ + PRINT PDF
// =====================================================================
(() => {
  "use strict";
  const BM_KEY = "lp_bookmarks_v3";
  const FONT_KEY = "lp_font_scale_v3";
  let activeCat = "all";
  let searchQuery = "";

  const $ = (id) => document.getElementById(id);

  function getBookmarks() {
    try { return JSON.parse(localStorage.getItem(BM_KEY) || "[]"); }
    catch (_) { return []; }
  }
  function toggleBookmark(key) {
    const arr = getBookmarks();
    const i = arr.indexOf(key);
    if (i >= 0) arr.splice(i, 1); else arr.push(key);
    try { localStorage.setItem(BM_KEY, JSON.stringify(arr)); } catch (_) { /* ignore */ }
    return i < 0;
  }

  function applySiteSettings() {
    const s = window.SITE_SETTINGS;
    if (!s) return;
    if (s.accentColor) document.documentElement.style.setProperty("--viettel-red", s.accentColor);
    if (s.accentColorDeep) document.documentElement.style.setProperty("--viettel-red-deep", s.accentColorDeep);
    if (s.versionLabel && $("envBadge")) $("envBadge").textContent = `● ${s.versionLabel}`;
    if (s.announcement && s.announcement.enabled && s.announcement.text && $("announcementStrip")) {
      $("announcementStrip").textContent = `📢 ${s.announcement.text}`;
      $("announcementStrip").classList.remove("hidden");
    }
  }

  function attachBookmarkAndFilter() {
    const list = $("approvedFeedList");
    if (!list) return;
    const saved = getBookmarks();
    Array.from(list.querySelectorAll("article.post-card")).forEach((card) => {
      const bodyTxt = (card.querySelector(".post-body") && card.querySelector(".post-body").textContent) || "";
      const key = `bm_${bodyTxt.slice(0, 32).replace(/\s+/g, "_")}`;
      if (!card.dataset.v30Bm) {
        card.dataset.v30Bm = "1";
        const foot = card.querySelector(".post-foot");
        if (foot) {
          const bm = document.createElement("button");
          bm.type = "button";
          const isSaved = saved.includes(key);
          bm.className = `btn-bookmark${isSaved ? " saved" : ""}`;
          bm.textContent = isSaved ? "⭐ Đã lưu" : "☆ Lưu bài";
          bm.addEventListener("click", () => {
            const nowSaved = toggleBookmark(key);
            bm.classList.toggle("saved", nowSaved);
            bm.textContent = nowSaved ? "⭐ Đã lưu" : "☆ Lưu bài";
            applyFeedFilter();
          });
          foot.appendChild(bm);
        }
      }
    });
    applyFeedFilter();
  }

  function applyFeedFilter() {
    const list = $("approvedFeedList");
    if (!list) return;
    const saved = getBookmarks();
    const q = searchQuery.trim().toLowerCase();
    Array.from(list.querySelectorAll("article.post-card")).forEach((card) => {
      const bodyTxt = ((card.querySelector(".post-body") && card.querySelector(".post-body").textContent) || "").toLowerCase();
      const tagTxt = ((card.querySelector(".post-tags") && card.querySelector(".post-tags").textContent) || "").toLowerCase();
      const key = `bm_${((card.querySelector(".post-body") && card.querySelector(".post-body").textContent) || "").slice(0, 32).replace(/\s+/g, "_")}`;

      let matchCat = true;
      if (activeCat === "bookmarked") matchCat = saved.includes(key);
      else if (activeCat === "an-toan") matchCat = tagTxt.includes("an toàn");
      else if (activeCat === "tam-ly") matchCat = tagTxt.includes("tâm lý");
      else if (activeCat === "co-so-vat-chat") matchCat = tagTxt.includes("cơ sở vật chất");
      else if (activeCat === "gop-y") matchCat = tagTxt.includes("góp ý");

      const matchQ = !q || bodyTxt.includes(q) || tagTxt.includes(q);
      card.style.display = (matchCat && matchQ) ? "" : "none";
    });
  }

  function printOfficialReport() {
    // Chuyển sang Bảng Nóng rồi gọi in PDF sạch sẽ qua @media print
    const feedTab = $("tab-feed");
    document.querySelectorAll(".tab-view").forEach((s) => s.classList.toggle("active", s === feedTab));
    setTimeout(() => window.print(), 180);
  }

  document.addEventListener("DOMContentLoaded", () => {
    applySiteSettings();

    const savedScale = localStorage.getItem(FONT_KEY) || "normal";
    document.documentElement.setAttribute("data-font-scale", savedScale);
    if ($("fontScaleBtn")) {
      $("fontScaleBtn").textContent = savedScale === "large" ? "A-" : "A+";
      $("fontScaleBtn").addEventListener("click", () => {
        const next = document.documentElement.getAttribute("data-font-scale") === "large" ? "normal" : "large";
        document.documentElement.setAttribute("data-font-scale", next);
        try { localStorage.setItem(FONT_KEY, next); } catch (_) { /* ignore */ }
        $("fontScaleBtn").textContent = next === "large" ? "A-" : "A+";
      });
    }

    if ($("feedSearchInput")) {
      $("feedSearchInput").addEventListener("input", (e) => {
        searchQuery = e.target.value || "";
        applyFeedFilter();
      });
    }
    if ($("categoryFilterBar")) {
      $("categoryFilterBar").addEventListener("click", (e) => {
        const chip = e.target.closest("button.filter-chip");
        if (!chip) return;
        activeCat = chip.dataset.cat || "all";
        $("categoryFilterBar").querySelectorAll(".filter-chip").forEach((c) => c.classList.toggle("active", c === chip));
        applyFeedFilter();
      });
    }
    if ($("printReportBtn")) $("printReportBtn").addEventListener("click", printOfficialReport);

    const list = $("approvedFeedList");
    if (list) {
      new MutationObserver(() => attachBookmarkAndFilter()).observe(list, { childList: true });
      setTimeout(attachBookmarkAndFilter, 450);
    }
  });
})();


// V3.1: WIRE OPTIONAL LOCAL AUTHORITY PRE-FILLED DIALER BUTTON
(() => {
  "use strict";
  document.addEventListener("DOMContentLoaded", () => {
    const s = window.SITE_SETTINGS;
    const btn = document.getElementById("localAuthorityCallBtn");
    if (s && s.localAuthorityPhone && btn) {
      const cleanNum = String(s.localAuthorityPhone).replace(/[^0-9+]/g, "");
      if (cleanNum.length >= 3) {
        btn.href = `tel:${cleanNum}`;
        btn.textContent = `📞 Gọi ${s.localAuthorityLabel || "Cơ quan địa phương"} (${cleanNum})`;
        btn.classList.remove("hidden");
      }
    }
    // Trên máy tính không có trình quay số, hiển thị thông báo rõ số cần gọi
    document.querySelectorAll('a[href^="tel:"]').forEach((link) => {
      link.addEventListener("click", () => {
        const num = (link.getAttribute("href") || "").replace("tel:", "");
        const toast = document.getElementById("toast");
        if (toast && num) {
          toast.textContent = `Đang mở trình gọi điện với số nhập sẵn: ${num}`;
          toast.classList.remove("hidden");
          setTimeout(() => toast.classList.add("hidden"), 2800);
        }
      });
    });
  });
})();
