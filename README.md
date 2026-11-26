# terminal-status-title

A [Pi](https://github.com/earendil-works/pi) extension that sets the terminal title to `<status> | <name>`, for example `⠹ | dev` while the agent works and `✓ | dev` once it is done.

## Install

```sh
pi install git:github.com/taekwondodev/terminal-status-title
```

## Behavior

The title has no Pi prefix; the default name is `dev`.

An explicit Pi session name takes precedence. Unnamed sessions show the repository name, resolved from Git's shared `.git` directory so linked worktrees and subdirectories keep the original project name. Other folders fall back to their directory name. Git lookup is local, has a one-second timeout, and is cached until the working directory changes or the session shuts down; spinner frames do not spawn Git. No model calls or automatic session renaming are used.

| Indicator | Meaning |
| --- | --- |
| spinner | the agent, a background child or a local command is working |
| `✓` | the agent settled without cancellation and nothing else is running |
| `○` | idle, or the last run was cancelled |

With [dev](https://github.com/taekwondodev/dev), the extension also listens on Pi's `dev/work-view` event channel, where dev publishes the live view of the session's background children and its count of running commands. A child counts as active while its status is `running` or `waiting`; commands count the same way, so the title agrees with the program status dev reports to the terminal. Views from other sessions and malformed views are ignored. Without dev, the title follows the agent alone.

## Check

```sh
npm run check
```

The check loads Pi's event bus from the managed Pi installation in `~/.pi/agent`, or from `PI_CODING_AGENT_DIR` when set.

## License

[MIT](LICENSE)
