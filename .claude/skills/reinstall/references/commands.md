# Reinstall: commands and traps

```sh
source ~/.nvm/nvm.sh && nvm use 22
cp outputs/installer/Asgard-2026.12.1-arm64.dmg outputs/installer/Asgard-2026.12.1-arm64-$(date +%H%M).dmg
npm run dist > work/dist.log 2>&1        # background; over two minutes

osascript -e 'tell application "Asgard" to quit'
for i in $(seq 1 25); do pgrep -x Asgard >/dev/null || break; sleep 1; done
pgrep -x Asgard && echo "still running: stop here"

mv /Applications/Asgard.app "$SCRATCH/Asgard-old.app"
ditto outputs/installer/mac-arm64/Asgard.app /Applications/Asgard.app
open /Applications/Asgard.app
sleep 10; pgrep -x Asgard
stat -f '%Sm' /Applications/Asgard.app/Contents/Resources/app.asar
grep -c -a '<a string only the new code has>' /Applications/Asgard.app/Contents/Resources/app.asar
```

## Traps

- **An installed build older than its data stops.** The settings schema is strict, so a build that meets a key a newer build wrote says so and refuses to run. The cure is always a newer installer.
- **The version does not change within a day**, so the installer file name is reused. Copy the old one first if it should be kept.
- **A new column is added on first open** when the store's shape changed. That has been tested on temporary databases, not on a copy of the real data: say so.
- **The improver patches the checkout.** With self-improvement on `auto`, the installed app applies changes to the checkout it was built from. Look at `git status` before building.
- **Quitting may be refused** by the app's own dialog when a session has unsaved turns. Wait for it; do not force it.
- The installer is unsigned and not notarized.
