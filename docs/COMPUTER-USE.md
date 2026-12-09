# Computer Use

Choose **Skills → Computer Use** in the message composer. It is selected per chat and can be changed while the agent is stopped. Other built-in skills can also be selected explicitly; relevant reference material continues to load automatically.

Computer Use requires a model configured for both image input and tool calling. Screenshots use native multimodal payloads for OpenAI-compatible, Anthropic and Gemini adapters. They are sent to the configured model and retained in local chat history. Older screenshot images are pruned from active model context while history remains viewable. Provider image-token budgeting is an estimate.

The tools inventory displays/windows; capture a display; move/click/double-click; drag; scroll; type Unicode; press keys/chords; and wait briefly. Each input action uses the latest screenshot identity and image coordinates, then returns a fresh screenshot. Bounds, age and display geometry are checked. One agent owns a desktop at a time, including across separate project worktrees. The Stop button prevents further actions; a short action already dispatched may finish.

For this computer, the native backend uses xcap and Enigo. macOS needs Screen Recording and Accessibility permissions for Desynced; the skill menu links to those OS settings. The application does not grant itself access or elevate itself. Windows input is subject to the active desktop, lock state and process integrity limits. Protected content and secure desktops may be inaccessible. Linux desktop control is not implemented.

For a Windows VM chat, controls are routed through PowerShell Direct into a one-shot interactive helper for the configured guest account. That account must be signed in with an unlocked desktop and able to register the temporary interactive task. The helper runs in the guest desktop rather than remoting session 0. It does not fall back to host input. Task files have restricted ACLs, requests/responses use an isolated job directory, and the task is removed afterward. Interrupted remoting can leave temporary files/tasks; the task has a 30-second execution limit and no trigger. Enterprise guest script policy may block it.

This is screenshot-driven interaction. Browser DOM selectors and semantic accessibility-tree element IDs are not implemented. The skill instructs the model to treat screen content as untrusted data and to verify visible outcomes.

Regression coverage includes leases, stale-frame rejection, coordinate transforms, image wire formats, context retention and skill selection. PowerShell parsing and INPUT interop layout were checked on macOS. Live mouse/keyboard execution with macOS permissions and Windows guest interaction still need acceptance testing; no external model key was provided for a live vision-agent task.

Sources: [Enigo API](https://docs.rs/enigo/0.6.1/enigo/), [xcap source](https://docs.rs/crate/xcap/0.9.11/source/), [OpenAI image input](https://developers.openai.com/api/docs/guides/images-vision), [Anthropic vision](https://platform.claude.com/docs/en/build-with-claude/vision), [Gemini image input](https://ai.google.dev/gemini-api/docs/image-understanding), [interactive task logon](https://learn.microsoft.com/en-us/windows/win32/taskschd/taskschedulerschema-logontype-principaltype-element).
