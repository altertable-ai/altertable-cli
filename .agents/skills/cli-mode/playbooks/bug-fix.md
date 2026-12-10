# Bug fix

1. Reproduce the bug through `bin/altertable` or a test. Write down the exact command, its input, and the observed stdout, stderr, and exit code.
2. Find the root cause, not the first place the symptom shows. Ask why the code allowed the wrong state; the answer is often a missing case in a type, a second source of truth, or a bypassed shared API from the [platform catalog](../platform.md).
3. Write a failing test through the command line or a module's public API that captures the reported behavior.
4. Look for the same cause elsewhere. Output, errors, HTTP, and config are shared by every command, so check every caller of the misused code and every copy of the faulty pattern. Each place with the same bug is part of this fix.
5. Fix the cause in every place you found, with the smallest change. Remove any guard that only hid the symptom.
6. If the same mistake could happen again, add a type, lint rule, or test that prevents it. When prevention needs a larger change, such as a new API, propose it instead.
7. Show that the reproduction no longer reproduces, then verify through [`verify-cli`](../../verify-cli/SKILL.md).
8. Report the cause, every place you fixed, and the proof.
