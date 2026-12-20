import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const out = path.join(root, "www");
const items = [
  "index.html",
  "styles.css",
  "site-settings.js",
  "app.js",
  "manifest.webmanifest",
  "sw.js",
  "icons",
  "assets"
];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const item of items) {
  const src = path.join(root, item);
  const dest = path.join(out, item);
  if (fs.existsSync(src)) {
    fs.cpSync(src, dest, { recursive: true });
  }
}

const configSrc = fs.existsSync(path.join(root, "config.js"))
  ? path.join(root, "config.js")
  : path.join(root, "config.example.js");
if (fs.existsSync(configSrc)) {
  fs.copyFileSync(configSrc, path.join(out, "config.js"));
}

console.log("[prepare-www] Đã đồng bộ bản chính thức + assets/cover-school.jpg sang www/");
