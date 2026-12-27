---
"@usevibejs/i18n": patch
---

Stop the CLI from overwriting files that it did not write. compile, pseudo, generate and extract refuse an output that is one of the resources or sources, and extract no longer replaces the types of generate. `output` in the config also takes a path for each command.
