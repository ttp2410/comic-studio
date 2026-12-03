#!/bin/zsh
cd -- "${0:A:h}"
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
studio_url="http://localhost:${PORT:-4173}"
if curl -fsS --max-time 2 "$studio_url/api/runtime" | grep -q '"engine":"rust"'; then
  if [[ -n ${COMIC_BIND_IP:-} ]]; then
    print "Comic Studio đang chạy. Dừng tiến trình cũ rồi mở lại để áp dụng COMIC_BIND_IP."
    read -r "?Nhấn Enter để đóng."
    exit 1
  fi
  open "$studio_url"
  exit 0
fi
if curl -fsS --max-time 2 "$studio_url/api/projects" >/dev/null 2>&1; then
  print "Hãy đóng cửa sổ Terminal đang chạy bản Comic Studio cũ rồi mở lại tệp này."
  read -r "?Nhấn Enter để đóng."
  exit 1
fi
if command -v cargo >/dev/null; then
  cargo build --release --locked || exit 1
fi
if [[ ! -x ./target/release/comic-studio ]]; then
  print "Cần Rust và Cargo để tạo bản chạy Comic Studio."
  read -r "?Nhấn Enter để đóng."
  exit 1
fi
exec ./target/release/comic-studio --open
