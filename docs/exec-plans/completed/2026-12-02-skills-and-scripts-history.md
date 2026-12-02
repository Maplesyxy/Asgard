# Skills and programmatic tool calling: history

> Status: **completed**. Dated findings, measurements and what was tried, moved word for word out of [the design doc](../../design-docs/skills-and-scripts.md) on 2026-12-02, when the design docs were split into rules, how it works, and history. Nothing here is a rule; the doc says how the thing works now.


## Skills

- A symbolic link in that folder is never followed, whether it stands for a skill file, a skill folder or a `SKILL.md`: a link can point anywhere the user can read, and its target would be imported into memory and indexed in every prompt (fixed 2026-12-02; `importSkills` used to follow them).
