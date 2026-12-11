#!/bin/bash
# サーバーの cron から AV番付 の毎朝の処理（daily.yml）を起こす。AV大全の取得（5:00〜）の後の 6:00
#   置き場所：サーバーの ~/bin/avbanzuke_dispatch.sh。cron：0 6 * * * $HOME/bin/avbanzuke_dispatch.sh
#   鍵：~/.x_dispatch_token（GitHub の token。このリポジトリの Actions に書き込める権限が要る）
TOKEN_FILE="$HOME/.x_dispatch_token"
[ -s "$TOKEN_FILE" ] || exit 0
for wait in 0 60 300; do
  sleep $wait
  curl -sf -X POST \
    -H "Authorization: Bearer $(cat "$TOKEN_FILE")" \
    -H "Accept: application/vnd.github+json" \
    https://api.github.com/repos/Ku-Ray/avbanzuke/actions/workflows/daily.yml/dispatches \
    -d '{"ref":"main"}' && { echo "$(TZ=Asia/Tokyo date '+%F %T') 起動" >> "$HOME/avbanzuke_dispatch.log"; exit 0; }
done
echo "$(TZ=Asia/Tokyo date '+%F %T') dispatch 失敗" >> "$HOME/avbanzuke_dispatch.log"
