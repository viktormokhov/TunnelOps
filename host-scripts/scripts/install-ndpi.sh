#!/bin/bash
# Сборка xt_ndpi + libxt_ndpi.so (betolj/ndpi-netfilter + bundled nDPI).
set -euo pipefail

KERNEL="$(uname -r)"
BUILD_ROOT="${NDPI_BUILD_ROOT:-/opt/tunnel-ops-host/build/ndpi}"
REPO_DIR="$BUILD_ROOT/ndpi-netfilter"
LOG="/var/log/tunnel-ops-install-ndpi.log"

log() { echo "[$(date -Iseconds)] $*" | tee -a "$LOG"; }

INSTALLED_KO="$(find "/lib/modules/${KERNEL}" -name 'xt_ndpi.ko' -print -quit 2>/dev/null || true)"
FORCE="${NDPI_FORCE_REBUILD:-0}"
if [ "$FORCE" != "1" ] && [ -n "$INSTALLED_KO" ] && lsmod | grep -q '^xt_ndpi'; then
  log "xt_ndpi уже для ядра $KERNEL ($INSTALLED_KO)"
  bash /opt/tunnel-ops-host/scripts/install-ndpi-blocks.sh 2>&1 | tee -a "$LOG" || true
  exit 0
fi
if [ -n "$INSTALLED_KO" ] && [ "$FORCE" != "1" ]; then
  log "модуль есть для $KERNEL, пробуем загрузить"
  depmod -a "$KERNEL" >/dev/null 2>&1 || true
  if modprobe xt_ndpi 2>/dev/null || insmod "$INSTALLED_KO" 2>/dev/null; then
    bash /opt/tunnel-ops-host/scripts/install-ndpi-blocks.sh 2>&1 | tee -a "$LOG" || true
    exit 0
  fi
  log "загрузка не удалась — пересборка"
fi
if [ "$FORCE" = "1" ]; then
  log "NDPI_FORCE_REBUILD=1 — полная пересборка под $KERNEL"
fi

export DEBIAN_FRONTEND=noninteractive
log "Зависимости для ядра $KERNEL"
apt-get update -qq
PKGS=(
  build-essential
  "linux-headers-${KERNEL}"
  git
  curl
  autoconf
  automake
  libtool
  pkg-config
  libpcap-dev
  libnfnetlink-dev
  libnetfilter-conntrack-dev
  libxtables-dev
  libip4tc-dev
  libip6tc-dev
)
apt-get install -y "${PKGS[@]}" 2>&1 | tee -a "$LOG"

mkdir -p "$BUILD_ROOT"
cd "$BUILD_ROOT"

if [ "$FORCE" = "1" ]; then
  log "Очистка дерева сборки"
  rm -rf "$REPO_DIR"
fi

if [ ! -d "$REPO_DIR/.git" ]; then
  log "Клонирование betolj/ndpi-netfilter"
  rm -rf "$REPO_DIR"
  git clone --depth 1 https://github.com/betolj/ndpi-netfilter.git "$REPO_DIR"
fi

cd "$REPO_DIR"

# GCC 13+: убрать -D_INIT (конфликт с crti.o), libxt_ndpi.c уже определяет _init().
if grep -q 'D_INIT=lib' ipt/Makefile; then
  sed -i 's/ -D_INIT=lib\$\*_init//' ipt/Makefile
  log "Патч ipt/Makefile: без -D_INIT"
fi
if ! grep -q nostartfiles ipt/Makefile; then
  sed -i 's/\$(CC) -shared -o \$@/\$(CC) -shared -nostartfiles -o \$@/' ipt/Makefile
  log "Патч ipt/Makefile: -nostartfiles"
fi

# kernel >= 5.6: do_gettimeofday удалён
if grep -q 'do_gettimeofday' src/main.c; then
  sed -i 's/do_gettimeofday(\&tv);/ktime_get_real_ts64(\&tv);/g' src/main.c
  sed -i '1i #include <linux/timekeeping.h>' src/main.c
  sed -i 's/struct timeval tv;/struct timespec64 tv;/g' src/main.c
  sed -i 's/tv\.tv_usec/tv.tv_nsec \/ NSEC_PER_USEC/g' src/main.c
  log "Патч src/main.c: ktime_get_real_ts64"
fi

# kernel >= 6.0: устаревшие conntrack API
if ! grep -q 'TO_NDPI_K68' src/main.c; then
  python3 - <<'PY'
from pathlib import Path
path = Path("src/main.c")
text = path.read_text(encoding="utf-8")
marker = "/* TO_NDPI_K68 */\n"
if marker.strip() not in text:
    text = text.replace(
        "} else if (nf_ct_is_untracked(ct)){",
        "#if LINUX_VERSION_CODE < KERNEL_VERSION(6, 0, 0)\n"
        "\t} else if (nf_ct_is_untracked(ct)){",
    )
    text = text.replace(
        "\t\treturn false;               \n\t}",
        "\t\treturn false;               \n\t}\n#endif",
        1,
    )
    text = text.replace(
        "\treturn nf_ct_l3proto_try_module_get (par->family);",
        "#if LINUX_VERSION_CODE < KERNEL_VERSION(6, 0, 0)\n"
        "\treturn nf_ct_l3proto_try_module_get (par->family);\n"
        "#else\n\treturn 0;\n#endif",
    )
    text = text.replace(
        "\tnf_ct_l3proto_module_put (par->family);",
        "#if LINUX_VERSION_CODE < KERNEL_VERSION(6, 0, 0)\n"
        "\tnf_ct_l3proto_module_put (par->family);\n"
        "#endif",
    )
    path.write_text(marker + text, encoding="utf-8")
PY
  log "Патч src/main.c: conntrack API kernel 6"
fi

for typedefs in nDPI-patch/src/include/ndpi_typedefs.h nDPI/src/include/ndpi_typedefs.h; do
  if [ -f "$typedefs" ]; then
    sed -i 's/time_t/long/g' "$typedefs"
  fi
done
python3 - <<'PY'
from pathlib import Path
mf = Path("src/Makefile")
text = mf.read_text(encoding="utf-8")
needle = '\tsed -i "s/^\\s*void ndpi_free_flow'
insert = '\tsed -i "s/time_t/long/g" ndpi_cpy/include/ndpi_typedefs.h;\n'
if insert.strip() not in text and needle in text:
    text = text.replace(needle, insert + needle, 1)
    mf.write_text(text, encoding="utf-8")
PY
log "Патч ndpi_typedefs.h: time_t -> long"

# kernel time helpers in bundled nDPI sources (userspace time_t/timeval недоступны в ядре)
patch_ndpi_kernel_time_sources() {
  local root="$1"
  [ -d "$root" ] || return 0
  while IFS= read -r -d '' f; do
    sed -i \
      -e 's/struct timespec /struct timespec64 /g' \
      -e 's/struct timeval/struct timespec64/g' \
      -e 's/getnstimeofday/ktime_get_real_ts64/g' \
      -e 's/do_gettimeofday(/ktime_get_real_ts64(/g' \
      -e 's/\btime_t\b/long/g' \
      "$f"
  done < <(find "$root" -type f \( -name '*.c' -o -name '*.h' \) -print0 2>/dev/null)
}
patch_ndpi_kernel_time_sources nDPI
patch_ndpi_kernel_time_sources nDPI-patch
log "Патч nDPI: kernel time API (time_t/timeval/do_gettimeofday)"

if ! grep -q 'linux/timekeeping.h' src/Makefile; then
  sed -i 's|^ccflags-y +=|ccflags-y += -include linux/timekeeping.h |' src/Makefile
  log "Патч src/Makefile: linux/timekeeping.h"
fi
if ! grep -q '\-Wno-error' src/Makefile; then
  sed -i 's|^ccflags-y +=|ccflags-y += -Wno-error |' src/Makefile
  log "Патч src/Makefile: -Wno-error"
fi

python3 - <<'PY'
from pathlib import Path
mf = Path("src/Makefile")
text = mf.read_text(encoding="utf-8")
needle = '\tsed -i "s/time_t/long/g" ndpi_cpy/include/ndpi_typedefs.h;'
insert = (
    '\tfind ${NDPI_SRC} -type f \\( -name "*.c" -o -name "*.h" \\) -exec sed -i '
    '"s/struct timeval/struct timespec64/g;s/do_gettimeofday(/ktime_get_real_ts64(/g;s/\\<time_t\\>/long/g" {} +;'
)
if insert not in text and needle in text:
    text = text.replace(needle, needle + "\n" + insert, 1)
    mf.write_text(text, encoding="utf-8")
# fix broken insert from earlier runs (missing tab / literal \n) and dedupe
text = mf.read_text(encoding="utf-8")
broken = (
    'find ${NDPI_SRC} -type f \\( -name "*.c" -o -name "*.h" \\) -exec sed -i '
    '"s/struct timeval/struct timespec64/g;s/do_gettimeofday(/ktime_get_real_ts64(/g;s/\\<time_t\\>/long/g" {} +;\\n\n'
)
text = text.replace(broken, insert + "\n")
text = text.replace(
    'find ${NDPI_SRC} -type f \\( -name "*.c" -o -name "*.h" \\) -exec sed -i '
    '"s/struct timeval/struct timespec64/g;s/do_gettimeofday(/ktime_get_real_ts64(/g;s/\\<time_t\\>/long/g" {} +;\n',
    "",
)
while text.count(insert) > 1:
    text = text.replace(insert + "\n", "", 1)
if insert not in text and needle in text:
    text = text.replace(needle, needle + "\n" + insert, 1)
mf.write_text(text, encoding="utf-8")
PY
log "Патч src/Makefile: ndpi_cpy time API"

NDPI_PATH="$(find "$REPO_DIR" -maxdepth 1 -type d -name 'nDPI*' ! -name 'nDPI-patch' | head -1)"
if [ -z "$NDPI_PATH" ]; then
  log "Распаковка nDPI.tar.gz"
  tar xzf nDPI.tar.gz
  NDPI_PATH="$(find "$REPO_DIR" -maxdepth 1 -type d -name 'nDPI*' ! -name 'nDPI-patch' | head -1)"
fi
if [ -z "$NDPI_PATH" ]; then
  log "ERROR: nDPI source not found"
  exit 1
fi
log "NDPI_PATH=$NDPI_PATH"

if [ -f "$NDPI_PATH/src/include/ndpi_typedefs.h" ]; then
  sed -i 's/time_t/long/g' "$NDPI_PATH/src/include/ndpi_typedefs.h"
  log "Патч nDPI: time_t -> long"
fi

MODULES_DIR="/lib/modules/${KERNEL}"
KERNEL_DIR="${MODULES_DIR}/build"
export NDPI_PATH MODULES_DIR KERNEL_DIR

log "Сборка iptables extension + kernel module"
make clean >/dev/null 2>&1 || true
make -j"$(nproc)" 2>&1 | tee -a "$LOG"
make modules_install 2>&1 | tee -a "$LOG"

XT_DIR="/usr/lib/$(uname -m)-linux-gnu/xtables"
[ -d "$XT_DIR" ] || XT_DIR="/lib/xtables"
mkdir -p "$XT_DIR"
cp -f ipt/libxt_ndpi.so "$XT_DIR/"
log "libxt_ndpi.so -> $XT_DIR"

mkdir -p /etc/modules-load.d
echo xt_ndpi > /etc/modules-load.d/xt_ndpi.conf
log "Автозагрузка: /etc/modules-load.d/xt_ndpi.conf"

depmod -a "$KERNEL"
modprobe xt_ndpi 2>&1 | tee -a "$LOG" || {
  KMOD="$(find "/lib/modules/${KERNEL}" -name xt_ndpi.ko -print -quit)"
  [ -n "$KMOD" ] && insmod "$KMOD" 2>&1 | tee -a "$LOG"
}

if ! lsmod | grep -q '^xt_ndpi'; then
  log "ERROR: xt_ndpi не загрузился"
  exit 1
fi

log "OK: xt_ndpi загружен"
head -5 /proc/net/xt_ndpi/proto 2>/dev/null | tee -a "$LOG" || true

META_DIR="${SING_BOX_DIR:-/opt/sing-box}/admin"
mkdir -p "$META_DIR"
python3 - <<PY
import json
from pathlib import Path
import subprocess

def field(name: str) -> str:
    r = subprocess.run(["modinfo", "-F", name, "xt_ndpi"], capture_output=True, text=True)
    return (r.stdout or "").strip().splitlines()[0].strip() if r.stdout else ""

meta = {
    "kernel": "${KERNEL}",
    "vermagic": field("vermagic"),
    "srcversion": field("srcversion"),
    "filename": field("filename"),
}
Path("${META_DIR}/xt_ndpi.meta.json").write_text(json.dumps(meta, indent=2) + "\\n", encoding="utf-8")
print("meta", meta)
PY
log "meta -> ${META_DIR}/xt_ndpi.meta.json"

if [ -x /opt/tunnel-ops-host/scripts/install-ndpi-blocks.sh ]; then
  bash /opt/tunnel-ops-host/scripts/install-ndpi-blocks.sh 2>&1 | tee -a "$LOG" || true
fi

log "Готово"