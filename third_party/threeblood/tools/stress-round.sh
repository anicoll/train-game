#!/bin/bash
# The official stress round: every engine version in turn, three runs each. It skips runs that exist, so it resumes.
# Run it with no build or other test beside it. THREERUST_STRESS can name a frozen threerust binary.
cd "$(dirname "$0")/.." || exit 1
for n in 1 2 3; do
  for arm in threenative-native threeblood-native godot threerust threenative-native-1t threeblood-native-mt godot-mt \
    threenative-native-redraw threeblood r188 threenative-web-1t threeblood-mt threenative-web threenative-web-redraw; do
    [ -f "docs/performance/rows/$arm-$n.json" ] && continue
    echo "=== $(date +%T) $arm $n load $(cut -d' ' -f1 /proc/loadavg)"
    [ $n = 1 ] && checked= || checked=--checked
    python3 tools/stress-gate.py measure "$arm" --run $n $checked 2>&1 | tail -3
  done
done
