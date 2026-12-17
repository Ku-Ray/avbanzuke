#!/usr/bin/env bash
# つながらない朝のためのやり直し：5回まで・60秒おき（mixhost へ GitHub からときどきつながらない。12-15・12-17 に失敗）
for n in 1 2 3 4 5; do
  "$@" && exit 0
  echo "失敗 $n 回目：60秒後にやり直す（$1）" >&2
  [ $n -lt 5 ] && sleep 60
done
exit 1
