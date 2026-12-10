#!/bin/bash
# 探测 12306 配额窗口恢复（三个前缀连续 200 才算恢复），恢复后自动跑完整刷新管线。
# 退化数据绝不发布：03 之后的校验和人工核对是闸门，本脚本只负责把数据抓回来。
cd "/d/dsh/车次罗盘"
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
DATE=$(date -d '+3 days' +%Y%m%d)
probe() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 15 \
    "https://search.12306.cn/search/v1/train/search?keyword=$1&date=$DATE&from_station=&to_station=" \
    -H "User-Agent: $UA" -H "Referer: https://www.12306.cn/"
}
for i in $(seq 1 60); do
  d=$(probe D); sleep 3; g=$(probe G); sleep 3; z=$(probe Z)
  echo "$(date '+%H:%M:%S') 探测#$i D=$d G=$g Z=$z"
  if [ "$d" = "200" ] && [ "$g" = "200" ] && [ "$z" = "200" ]; then
    echo "配额窗口恢复，5 分钟后开始完整抓取（避开刚打开的窗口峰值）"
    sleep 300
    node scripts/crawl/01-fetch-index.mjs && \
    node scripts/crawl/02-fetch-schedules.mjs && \
    node scripts/crawl/03-build.mjs && \
    echo "REFRESH_DONE" && exit 0
    echo "管线中途失败（可能限流又来了），回到探测循环"
  fi
  sleep 600
done
echo "探测 10 小时仍未恢复，放弃"
exit 1
