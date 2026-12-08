---
description: Desktop notifications, the same line on a phone through an ntfy topic, what may be in it, and the `notify` tool
covers: [src/main/notify.ts, src/main/engine.ts, src/main/index.ts]
tests: yes
live: never
reviewed: 2026-12-05
---
# Notifications

Code: src/main/notify.ts (`Notifier`, `topicIssue`, `serverIssue`, `approvalLine`), src/main/engine.ts (`onNotify`, the `notify` tool), src/main/index.ts (wiring, `testNotify`).

## Rules

- Out of the box a notification is shown on this machine and nothing leaves it. Test: "out of the box a notification is shown on this machine and nothing leaves it".
- The phone is reached only through a topic and a server the user set, never one a model chose. Test: "with a topic set, the same line is published to the user's server as one JSON message".
- A turn that handled private memory sends a fixed line, never its own text. Test: "a turn that handled private memory sends a fixed line, on the phone and on the desktop, and never its own text".
- A prompt is announced by its kind and carries nothing of the command or path in it. Test: "a prompt is announced by its kind and carries nothing of what it asks about".
- No topic that is short or a name, and no server that is not encrypted. Test: "the phone is not tried without a long random topic or with a server that is not encrypted".
- Nothing is sent to someone looking at the window, and a kind switched off is not sent. Test: "a kind that is switched off is not sent, and nothing is sent to someone looking at the window".
- Notifications are rate limited. Test: "notifications are limited: not two of a kind at once, and not a stream".
- A notification that fails never fails the turn. Test: "a notification that cannot be delivered says so and never throws, and long text is cut".
- The `notify` tool exists only where something is listening, and stops at three a turn. Test: "the notify tool is offered only where something is listening, sends what it was given, and stops at three a turn".
- A finished request notifies once, with one line of the reply. Test: "a finished reply notifies once with its first line, and a sealed reply is marked private".
- A new best score notifies; an attempt that did not improve does not. Test: "a scored attempt that sets a new best notifies with the score, and one that does not stays quiet".

## How it works

### What it is for

Long work runs while the user is elsewhere. Three things are worth interrupting them for: the reply is finished, a prompt is holding the turn until they answer, and a scored attempt set a new best. A fourth is whatever they asked for by name ("ping me when the score passes 0.9"), which the model sends with the `notify` tool.

### Two channels

The desktop channel is Electron's `Notification`, shown by main; clicking it brings the window forward. The phone channel is [ntfy](https://ntfy.sh): one JSON message published to a topic on a server, which the ntfy app on a phone, another computer or a browser tab is subscribed to. It needs no account and no key, and a self-hosted server works by changing the address in Settings.

ntfy was chosen over a push service with an account because the only thing to set up is the app and a topic, and over a chat-app webhook because a topic can be thrown away and regenerated in one click.

### What leaves the machine

The phone channel is the one place, besides a provider call, where text leaves the machine without a question each time. The standing answer is the user's own: it is off until they set a topic and switch it on in Settings, which is the same shape as the web-access switch. This is a stated exception to "anything that leaves the machine goes through `Engine.approve`", and it is kept narrow:

- The destination is two settings. No tool takes an address.
- A title is cut to 80 characters and a line to 200.
- A turn that handled private memory, a sealed reply and a chat locked to Claude send `PRIVATE_LINE` under a fixed title, on both channels.
- A prompt sends `approvalLine(kind)`: that a command, a file change or a web request is waiting. The command, the folder and the address stay in the dialog.
- A topic is the whole of its own protection, so `topicIssue` refuses anything under 16 characters, and Settings generates a random one.

### When

`Notifier.send` drops a kind that is switched off, and drops finished replies, prompts and new bests while the window is in front (`notifyAway`). What the user asked for by name and the Settings test are sent regardless. At most ten a minute across all kinds, and three seconds between two of one kind, because a loop that notifies on every pass gets the whole feature switched off.

A finished request notifies once, from `Engine.send`, after an auto-loop has run all its passes. The approval notification is sent from the consent seam in main before the window is brought forward, while the user still counts as away.

### The `notify` tool

Offered only when `Engine.onNotify` is set, which main does when there is a window. Headless has no desktop and nobody the engine should be reaching, so the tool is absent there. It takes one line, is refused after three in a turn, and its result tells the model that delivery is not confirmed, so it does not tell the user something arrived.

It is described as a notification and nothing else: not a scheduler, not a way to reach anyone but the user, not control of the computer. Asgard cannot wake itself, so a reminder for a time when it is closed is still not possible, and the tool description says what it is not. A turn that starts later while the app is open is [scheduled work](scheduled-work.md), a separate tool with its own prompt.

## History

- 2026-12-05: Astro reported this as a gap twice on the same day, and the improver built a `notify` tool and a `remind` tool. Both were rolled back because the checkout it built from did not compile at the time, for an unrelated reason. This implementation was written by hand afterwards, with the phone channel the improver's version had left out.
