#!/usr/bin/env bash
set -euo pipefail

# Build a portable self-executable Ariadeck container bundle using MINCS polecat.
# Bundles Node.js, @ariadeck/mcp-server, @ariadeck/core (with better-sqlite3 and
# sharp), built @ariadeck/desktop static UI assets, and minimal fontconfig fonts
# for deterministic SVG-to-PNG snapshots.

SOURCE="${BASH_SOURCE[0]}"
while [[ -L "${SOURCE}" ]]; do
  DIR="$(cd -P "$(dirname "${SOURCE}")" && pwd)"
  SOURCE="$(readlink "${SOURCE}")"
  [[ "${SOURCE}" != /* ]] && SOURCE="${DIR}/${SOURCE}"
done
SCRIPT_DIR="$(cd -P "$(dirname "${SOURCE}")" && pwd)"
REPO_ROOT="$(cd -P "${SCRIPT_DIR}/.." && pwd)"

OUTPUT_PATH="${REPO_ROOT}/dist/ariadeck.sh"
FORMAT="sh"
COMP="auto"
PROBE_PORT="${ARIADECK_PORT:-3456}"
PORT_EXPLICIT=false
ROOTFS="/"
TARGET_ARCH=""
SKIP_BUILD=false
INCLUDE_CJK_FONT=true

usage() {
  cat <<'EOF'
Usage: build-polecat.sh [options]

Build a self-executable Ariadeck container bundle (or .sfs/.tgz rootfs archive)
using MINCS polecat.

Options:
  -o, --output <FILE>    Output file path (default: dist/ariadeck.sh)
  -f, --format <FORMAT>  Output format: sh, sfs, squashfs, tgz (default: sh)
  --comp <ALGO>          SquashFS compression: auto, zstd, gzip, lz4, lzo, xz,
                         lzma, none (default: auto)
  --port <PORT>          Local loopback port used during trapping probe
                         (default: $ARIADECK_PORT or 3456)
  --rootfs <DIR|IMAGE>   Source rootfs directory or marten image (default: /)
  --arch <ARCH>          Cross-architecture target forwarded to polecat --arch
  --skip-build           Skip `pnpm build` when dist outputs already exist
  --no-cjk-font          Omit CJK fallback font to reduce bundle size
  -h, --help             Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -o|--output)
      [[ $# -ge 2 ]] || { echo "Error: $1 requires a file path." >&2; exit 1; }
      OUTPUT_PATH="$2"
      shift 2
      ;;
    --output=*)
      OUTPUT_PATH="${1#*=}"
      shift
      ;;
    -f|--format)
      [[ $# -ge 2 ]] || { echo "Error: $1 requires a format." >&2; exit 1; }
      FORMAT="$2"
      shift 2
      ;;
    --format=*)
      FORMAT="${1#*=}"
      shift
      ;;
    --comp)
      [[ $# -ge 2 ]] || { echo "Error: $1 requires a compression algorithm." >&2; exit 1; }
      COMP="$2"
      shift 2
      ;;
    --comp=*)
      COMP="${1#*=}"
      shift
      ;;
    --port)
      [[ $# -ge 2 ]] || { echo "Error: $1 requires a port number." >&2; exit 1; }
      PROBE_PORT="$2"
      PORT_EXPLICIT=true
      shift 2
      ;;
    --port=*)
      PROBE_PORT="${1#*=}"
      PORT_EXPLICIT=true
      shift
      ;;
    --rootfs)
      [[ $# -ge 2 ]] || { echo "Error: $1 requires a directory or image name." >&2; exit 1; }
      ROOTFS="$2"
      shift 2
      ;;
    --rootfs=*)
      ROOTFS="${1#*=}"
      shift
      ;;
    --arch|--cross)
      [[ $# -ge 2 ]] || { echo "Error: $1 requires an architecture." >&2; exit 1; }
      TARGET_ARCH="$2"
      shift 2
      ;;
    --arch=*|--cross=*)
      TARGET_ARCH="${1#*=}"
      shift
      ;;
    --skip-build)
      SKIP_BUILD=true
      shift
      ;;
    --no-cjk-font)
      INCLUDE_CJK_FONT=false
      shift
      ;;
    --)
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

case "${FORMAT}" in
  sh|sfs|squashfs|tgz) ;;
  *)
    echo "Error: unsupported format '${FORMAT}' (expected sh, sfs, squashfs, or tgz)." >&2
    exit 1
    ;;
esac

if ! [[ "${PROBE_PORT}" =~ ^[0-9]+$ ]] || (( PROBE_PORT < 1 || PROBE_PORT > 65535 )); then
  echo "Error: invalid --port value '${PROBE_PORT}'." >&2
  exit 1
fi

for cmd in polecat pnpm node curl mksquashfs; do
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "Error: required tool '${cmd}' not found in PATH." >&2
    exit 1
  fi
done

# Ensure the loopback probe port is free so trapping never collides with an
# already-running Ariadeck instance on the host.
is_port_free() {
  node -e '
    const net = require("node:net");
    const port = Number(process.argv[1]);
    const srv = net.createServer();
    srv.once("error", () => process.exit(1));
    srv.once("listening", () => srv.close(() => process.exit(0)));
    srv.listen(port, "127.0.0.1");
  ' "$1" >/dev/null 2>&1
}

if ! is_port_free "${PROBE_PORT}"; then
  if [[ "${PORT_EXPLICIT}" == true ]]; then
    echo "Error: requested --port ${PROBE_PORT} is already in use on 127.0.0.1." >&2
    exit 1
  fi
  FREE_PORT="$(node -e '
    const net = require("node:net");
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      console.log(srv.address().port);
      srv.close();
    });
  ')"
  echo "[build-polecat] Port ${PROBE_PORT} is already in use on 127.0.0.1; using free probe port ${FREE_PORT}."
  PROBE_PORT="${FREE_PORT}"
fi

if [[ "${OUTPUT_PATH}" != /* ]]; then
  OUTPUT_PATH="${PWD}/${OUTPUT_PATH}"
fi
mkdir -p "$(dirname "${OUTPUT_PATH}")"

# Build workspace packages unless --skip-build was passed and artifacts exist
if [[ "${SKIP_BUILD}" == false \
   || ! -f "${REPO_ROOT}/packages/core/dist/index.js" \
   || ! -f "${REPO_ROOT}/packages/mcp-server/dist/cli.js" \
   || ! -f "${REPO_ROOT}/apps/desktop/dist/index.html" ]]; then
  echo "[build-polecat] Building Ariadeck workspace packages..."
  (cd "${REPO_ROOT}" && pnpm build)
fi

WORK_DIR="$(mktemp -d "${XDG_RUNTIME_DIR:-/tmp}/ariadeck-polecat-XXXXXXXX")"
cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

STAGE_DIR="${WORK_DIR}/ariadeck"
echo "[build-polecat] Deploying production dependencies into staging directory..."
(cd "${REPO_ROOT}" && pnpm --filter @ariadeck/mcp-server --prod deploy "${STAGE_DIR}")

# Remove development sources, tests, sourcemaps, type declarations, local DBs,
# unused musl sharp prebuilds (for glibc targets), and any symlinks pointing
# back outside the staged directory into the host workspace.
rm -rf \
  "${STAGE_DIR}/src" \
  "${STAGE_DIR}/tsconfig.json" \
  "${STAGE_DIR}/dist/__tests__" \
  "${STAGE_DIR}"/*.db "${STAGE_DIR}"/*.db-wal "${STAGE_DIR}"/*.db-shm \
  "${STAGE_DIR}/node_modules/.pnpm/@img+sharp-libvips-linuxmusl-"* \
  "${STAGE_DIR}/node_modules/.pnpm/@img+sharp-linuxmusl-"*

while IFS= read -r -d '' link_path; do
  target="$(readlink -m "${link_path}" 2>/dev/null || true)"
  case "${target}" in
    "${STAGE_DIR}"|"${STAGE_DIR}"/*) ;;
    *) rm -f "${link_path}" ;;
  esac
done < <(find "${STAGE_DIR}/node_modules" -type l -print0)

CORE_PKG_DIR="$(readlink -f "${STAGE_DIR}/node_modules/@ariadeck/core")"
rm -rf \
  "${CORE_PKG_DIR}/src" \
  "${CORE_PKG_DIR}/tsconfig.json" \
  "${CORE_PKG_DIR}/dist/__tests__"
find "${STAGE_DIR}/dist" "${CORE_PKG_DIR}/dist" -type f \( -name '*.map' -o -name '*.d.ts' \) -delete

# Bundle built Desktop UI static assets
cp -a "${REPO_ROOT}/apps/desktop/dist" "${STAGE_DIR}/ui"

# Resolve Node.js binary path for the container.
# If Node lives under /home/* (e.g., nvm/fnm/volta), copy it into /opt/ariadeck/bin
# so EXCLUDE_PATHS="/home/*" does not exclude the runtime binary.
HOST_NODE_BIN="$(readlink -f "$(command -v node)")"
if [[ "${HOST_NODE_BIN}" == /home/* ]]; then
  mkdir -p "${STAGE_DIR}/bin"
  cp -L "${HOST_NODE_BIN}" "${STAGE_DIR}/bin/node"
  chmod 0755 "${STAGE_DIR}/bin/node"
  CONTAINER_NODE_BIN="/opt/ariadeck/bin/node"
else
  CONTAINER_NODE_BIN="${HOST_NODE_BIN}"
fi

# Bundle minimal TrueType/OpenType fonts and a self-contained fontconfig file
# so sharp/librsvg renders crisp SVG-to-PNG exports without scanning host X11 fonts.
mkdir -p "${STAGE_DIR}/fonts"
copy_font_if_exists() {
  local src="$1"
  if [[ -n "${src}" && -f "${src}" ]]; then
    local base
    base="$(basename "${src}")"
    if [[ ! -f "${STAGE_DIR}/fonts/${base}" ]]; then
      cp -L "${src}" "${STAGE_DIR}/fonts/${base}"
    fi
  fi
}

for font_candidate in \
  /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf \
  /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf \
  /usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf \
  /usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf \
  /usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf; do
  copy_font_if_exists "${font_candidate}"
done

if command -v fc-match >/dev/null 2>&1; then
  if [[ -z "$(ls -A "${STAGE_DIR}/fonts" 2>/dev/null || true)" ]]; then
    copy_font_if_exists "$(fc-match "sans-serif" -f "%{file}\n" 2>/dev/null || true)"
    copy_font_if_exists "$(fc-match "monospace" -f "%{file}\n" 2>/dev/null || true)"
  fi
  if [[ "${INCLUDE_CJK_FONT}" == true ]]; then
    copy_font_if_exists "$(fc-match "sans-serif:lang=ja" -f "%{file}\n" 2>/dev/null || true)"
  fi
fi

cat > "${STAGE_DIR}/fonts/fonts.conf" <<'EOF'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <dir>/opt/ariadeck/fonts</dir>
  <cachedir>/tmp/ariadeck-cache/fontconfig</cachedir>
</fontconfig>
EOF

# Write container entrypoint supporting both HTTP+UI+MCP (default) and stdio MCP modes.
cat > "${STAGE_DIR}/entrypoint.sh" <<EOF
#!/bin/sh
set -eu

DATA_DIR="\${ARIADECK_DATA_DIR:-/data}"
RUNTIME_DIR="\${ARIADECK_RUNTIME_DIR:-/run/ariadeck}"
CACHE_DIR="\${ARIADECK_CACHE_DIR:-/tmp/ariadeck-cache}"
mkdir -p "\$DATA_DIR" "\$RUNTIME_DIR" "\$CACHE_DIR/fontconfig"

export HOME="\$DATA_DIR"
export XDG_DATA_HOME="\$DATA_DIR"
export XDG_CONFIG_HOME="\$DATA_DIR"
export XDG_CACHE_HOME="\$CACHE_DIR"
export FONTCONFIG_FILE="\${FONTCONFIG_FILE:-/opt/ariadeck/fonts/fonts.conf}"
export ARIADECK_DB_PATH="\${ARIADECK_DB_PATH:-\$DATA_DIR/ariadeck.db}"
export ARIADECK_MEDIA_DIR="\${ARIADECK_MEDIA_DIR:-\$DATA_DIR/media}"
export ARIADECK_AUTH_TOKEN_FILE="\${ARIADECK_AUTH_TOKEN_FILE:-\$DATA_DIR/auth-token}"
export ARIADECK_PID_FILE="\${ARIADECK_PID_FILE:-\$RUNTIME_DIR/ariadeck.pid}"

if [ "\${1:-}" = "mcp" ] || [ "\${1:-}" = "--mcp-stdio" ]; then
  shift
  exec "${CONTAINER_NODE_BIN}" /opt/ariadeck/dist/cli.js "\$@"
fi

exec "${CONTAINER_NODE_BIN}" /opt/ariadeck/dist/cli.js \\
  --http \\
  "\$@" \\
  --ui-dir /opt/ariadeck/ui
EOF
chmod 0755 "${STAGE_DIR}/entrypoint.sh"

# Generate polecat build script with automated test_command() probing all runtime paths.
POLECAT_SCRIPT="${WORK_DIR}/ariadeck.polecat"
cat > "${POLECAT_SCRIPT}" <<EOF
STAGE_DIR="${STAGE_DIR}"
COMMAND="/opt/ariadeck/entrypoint.sh"
RMDIRS="/data /run/ariadeck /tmp/ariadeck-cache /home"
MKDIRS="/data /run/ariadeck"
EXCLUDE_PATHS="/home/* /usr/share/fonts/X11/*"
TRAP_ENV="ARIADECK_AUTH_TOKEN=polecat-build-probe-token ARIADECK_PORT=${PROBE_PORT}"
SQUASHFS_COMP="${COMP}"
EOF

cat >> "${POLECAT_SCRIPT}" <<'EOF'

install_command() {
  mkdir -p /opt /data /run/ariadeck /tmp/ariadeck-cache
  cp -a "$STAGE_DIR" /opt/ariadeck
  chmod 0755 /opt/ariadeck/entrypoint.sh
}

test_command() {
  _port="${ARIADECK_PORT:-3456}"
  _base="http://127.0.0.1:${_port}"
  _token="${ARIADECK_AUTH_TOKEN}"

  # Wait for Ariadeck HTTP server to listen
  _i=0
  while [ "$_i" -lt 100 ]; do
    if curl -fsS "${_base}/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.1
    _i=$((_i + 1))
  done
  curl -fsS "${_base}/api/health" >/dev/null

  # Exercise Desktop UI static hosting
  curl -fsS "${_base}/" >/dev/null
  curl -fsS "${_base}/manifest.webmanifest" >/dev/null

  # Exercise REST API: board, cards, edge, image attachment, exports, and MCP
  _board_id=$(curl -fsS -X POST "${_base}/api/boards" \
    -H "Authorization: Bearer ${_token}" \
    -H "Content-Type: application/json" \
    -d '{"title":"Polecat Probe Board","description":"Build trapping probe"}' \
    | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(d.board.id);')
  [ -n "$_board_id" ]

  _c1=$(curl -fsS -X POST "${_base}/api/cards" \
    -H "Authorization: Bearer ${_token}" \
    -H "Content-Type: application/json" \
    -d "{\"boardId\":\"${_board_id}\",\"title\":\"Card A\",\"content\":\"Hello **Ariadeck**\"}" \
    | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(d.card.id);')
  _c2=$(curl -fsS -X POST "${_base}/api/cards" \
    -H "Authorization: Bearer ${_token}" \
    -H "Content-Type: application/json" \
    -d "{\"boardId\":\"${_board_id}\",\"title\":\"Card B\",\"content\":\"CJK font probe (\\u65e5\\u672c\\u8a9e)\"}" \
    | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(d.card.id);')

  curl -fsS -X POST "${_base}/api/edges" \
    -H "Authorization: Bearer ${_token}" \
    -H "Content-Type: application/json" \
    -d "{\"boardId\":\"${_board_id}\",\"sourceCardId\":\"${_c1}\",\"targetCardId\":\"${_c2}\",\"relationType\":\"blocks\"}" \
    >/dev/null

  # Attach a 1x1 PNG (exercises sharp decoding, WebP thumbnail generation, and CAS storage)
  _png_b64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
  _att_id=$(curl -fsS -X POST "${_base}/api/cards/${_c1}/attachments/image" \
    -H "Authorization: Bearer ${_token}" \
    -H "Content-Type: application/json" \
    -d "{\"data\":\"${_png_b64}\",\"mimeType\":\"image/png\",\"caption\":\"probe\",\"setAsCover\":true}" \
    | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(d.attachment.id);')
  [ -n "$_att_id" ]

  curl -fsS -H "Authorization: Bearer ${_token}" "${_base}/api/media/attachments/${_att_id}/thumb" >/dev/null
  curl -fsS -H "Authorization: Bearer ${_token}" "${_base}/api/media/attachments/${_att_id}/original" >/dev/null

  # Exercise timeline computation and all export formats (including PNG via sharp/librsvg/fontconfig)
  curl -fsS -X POST -H "Authorization: Bearer ${_token}" -H "Content-Type: application/json" \
    -d '{"applyToCards":true}' "${_base}/api/boards/${_board_id}/timeline/compute" >/dev/null
  curl -fsS -H "Authorization: Bearer ${_token}" "${_base}/api/boards/${_board_id}/export/markdown" >/dev/null
  curl -fsS -H "Authorization: Bearer ${_token}" "${_base}/api/boards/${_board_id}/export/mermaid" >/dev/null
  curl -fsS -H "Authorization: Bearer ${_token}" "${_base}/api/boards/${_board_id}/export/dot" >/dev/null
  curl -fsS -H "Authorization: Bearer ${_token}" "${_base}/api/boards/${_board_id}/export/svg" >/dev/null
  curl -fsS -H "Authorization: Bearer ${_token}" "${_base}/api/boards/${_board_id}/export/png?raw=true" >/dev/null
  curl -fsS -H "Authorization: Bearer ${_token}" "${_base}/api/boards/${_board_id}/export/json" >/dev/null

  # Exercise Streamable HTTP MCP endpoint
  curl -fsS -X POST "${_base}/mcp" \
    -H "Authorization: Bearer ${_token}" \
    -H "Content-Type: application/json" \
    -H "Accept: application/json, text/event-stream" \
    -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"polecat-probe","version":"0.1.0"}}}' \
    >/dev/null
  curl -fsS -X POST "${_base}/mcp" \
    -H "Authorization: Bearer ${_token}" \
    -H "Content-Type: application/json" \
    -H "Accept: application/json, text/event-stream" \
    -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' \
    >/dev/null

  echo "[build-polecat] All Ariadeck HTTP/UI/Media/Export(PNG)/MCP probes passed."
}
EOF

POLECAT_ARGS=(
  -f "${FORMAT}"
  --comp "${COMP}"
  -o "${OUTPUT_PATH}"
  -s "${POLECAT_SCRIPT}"
)
if [[ -n "${TARGET_ARCH}" ]]; then
  POLECAT_ARGS+=(--arch "${TARGET_ARCH}")
fi

echo "[build-polecat] Running polecat to build ${OUTPUT_PATH}..."
polecat "${POLECAT_ARGS[@]}" "${ROOTFS}"
