#!/bin/bash
# 构建「签到.app」：编译 Swift 外壳、打进图标、把服务与前端塞进 Resources
set -euo pipefail
cd "$(dirname "$0")"

ROOT="$(cd .. && pwd)"
OUT="$ROOT/dist/签到.app"
BIN_NAME="wbcheckin"

rm -rf "$ROOT/dist"
mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources/app"

echo "→ 编译外壳"
swiftc -O -parse-as-library main.swift -o "$OUT/Contents/MacOS/$BIN_NAME" \
  -framework Cocoa -framework WebKit

echo "→ 生成图标"
rm -rf iconset AppIcon.iconset build; mkdir -p AppIcon.iconset
swift make_icon.swift "$PWD/AppIcon.iconset" >/dev/null
# iconutil 只认 10 个固定文件名，多余的尺寸会让它报 Invalid Iconset
rm -f AppIcon.iconset/icon_64x64*.png AppIcon.iconset/icon_1024x1024*.png
iconutil -c icns AppIcon.iconset -o "$OUT/Contents/Resources/AppIcon.icns"
cp AppIcon.iconset/status-check*.png "$OUT/Contents/Resources/" 2>/dev/null || true

echo "→ 编译独立服务（bun --compile，朋友机器零依赖）"
BUN="$HOME/.bun/bin/bun"
command -v bun >/dev/null && BUN="$(command -v bun)"
"$BUN" build --compile --target=bun-darwin-arm64 ../server/index.mjs --outfile checkin-server-arm64 >/dev/null

echo "→ 打包服务与前端"
rsync -a --exclude '*.tmp-*' "$ROOT/server" "$OUT/Contents/Resources/app/"
rsync -a "$ROOT/web" "$OUT/Contents/Resources/app/"
cp checkin-server-arm64 "$OUT/Contents/Resources/" 2>/dev/null || echo "⚠️ 服务二进制缺失"

cat > "$OUT/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>签到</string>
  <key>CFBundleDisplayName</key><string>签到</string>
  <key>CFBundleExecutable</key><string>wbcheckin</string>
  <key>CFBundleIdentifier</key><string>com.zkb.wbcheckin.lite</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.1.1</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.utilities</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
PLIST

echo "→ 本地签名"
codesign --force --deep --sign - "$OUT" 2>/dev/null || true
codesign --verify --strict "$OUT" && echo "签名有效"

echo "完成：$OUT"
