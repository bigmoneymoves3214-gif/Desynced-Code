"use strict";
const $ = (id) => document.getElementById(id);
let selected = "",
  connected = false,
  requestBusy = false,
  polling = false,
  current = null,
  rendered = "";
const showError = (error) => {
  $("error").textContent = String(error.message || error);
  $("error").hidden = false;
};
const clearError = () => {
  $("error").hidden = true;
};
async function api(path, body) {
  const response = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path !== "pair") setConnected(false);
    throw new Error(value.error || "Request failed (" + response.status + ")");
  }
  return value;
}
function setConnected(value) {
  connected = value;
  $("pairing").hidden = value;
  $("workspace").hidden = !value;
  $("disconnect").hidden = !value;
}
function options(id, entries, label, placeholder) {
  const element = $(id),
    old = element.value;
  const key = JSON.stringify(entries.map((entry) => [entry.id, label(entry)]));
  if (element.dataset.optionsKey === key) return;
  element.dataset.optionsKey = key;
  element.replaceChildren();
  if (placeholder) element.append(new Option(placeholder, ""));
  for (const item of entries) element.append(new Option(label(item), item.id));
  if (entries.some((item) => item.id === old)) element.value = old;
}
async function loadState() {
  const data = await api("state");
  setConnected(true);
  options(
    "chats",
    [...data.sessions].reverse(),
    (s) => s.title + (s.executionTarget ? " · VM" : ""),
    "Choose a chat",
  );
  options("projects", data.projects, (p) => p.name);
  options("providers", data.providers, (p) => p.name + " · " + p.model);
  $("mode").textContent =
    data.permissionMode === "bypass"
      ? "Bypass permissions"
      : "Permissions: " + data.permissionMode;
  if (selected && data.sessions.some((s) => s.id === selected))
    $("chats").value = selected;
  else selected = $("chats").value;
  await loadChat();
}
function node(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}
async function loadChat() {
  $("empty").hidden = !!selected;
  $("conversation").hidden = !selected;
  $("prompt-form").hidden = !selected;
  if (!selected) return;
  const chatId = selected,
    data = await api("chats/" + encodeURIComponent(chatId));
  if (chatId !== selected) return;
  current = data;
  const running = ["running", "approval"].includes(data.session.status);
  $("status").textContent = data.error
    ? "Agent error: " + data.error
    : data.session.status === "approval"
      ? "Waiting for your approval"
      : running
        ? "Working on your computer…"
        : data.session.status;
  $("send").disabled = requestBusy || running;
  $("stop").hidden = !running;
  const renderKey = JSON.stringify([
    chatId,
    data.messages,
    data.preview,
    data.approvals,
    data.changes,
  ]);
  if (renderKey === rendered) return;
  rendered = renderKey;
  const nearBottom =
    window.innerHeight + window.scrollY >= document.body.scrollHeight - 150;
  const fragment = document.createDocumentFragment();
  for (const message of data.messages) {
    if (!message.content) continue;
    const article = node(
      "article",
      "message " + (message.role === "user" ? "user" : "assistant"),
    );
    article.append(
      node("small", "", message.role === "user" ? "You" : "Desynced"),
      node("pre", "", message.content),
    );
    fragment.append(article);
  }
  if (data.preview) {
    const preview = node("article", "message assistant");
    preview.append(
      node("small", "", "Desynced · working"),
      node("pre", "", data.preview),
    );
    fragment.append(preview);
  }
  $("messages").replaceChildren(fragment);
  $("approvals").replaceChildren();
  for (const approval of data.approvals) {
    const card = node("section", "approval");
    card.append(
      node("h3", "", "Approval required"),
      node("strong", "", approval.tool),
      node("pre", "", JSON.stringify(approval.arguments, null, 2)),
    );
    const row = node("div", "row");
    for (const approved of [false, true]) {
      const button = node(
        "button",
        approved ? "primary" : "quiet",
        approved ? "Approve once" : "Deny",
      );
      button.type = "button";
      button.onclick = () =>
        action(async () => {
          button.disabled = true;
          await api("approvals", { id: approval.id, approved });
          await loadChat();
        });
      row.append(button);
    }
    card.append(row);
    $("approvals").append(card);
  }
  $("changes").replaceChildren();
  for (const change of data.changes) {
    const button = node(
      "button",
      "change",
      change.path + " · " + change.status,
    );
    button.type = "button";
    button.onclick = () =>
      action(async () => {
        const result = await api("changes/" + encodeURIComponent(change.id));
        $("diff-title").textContent = result.path;
        $("diff").replaceChildren();
        for (const line of result.diff.split("\n"))
          $("diff").append(
            node(
              "span",
              line.startsWith("+") && !line.startsWith("+++")
                ? "added"
                : line.startsWith("-") && !line.startsWith("---")
                  ? "removed"
                  : "",
              line || " ",
            ),
          );
        $("diff-dialog").showModal();
      });
    $("changes").append(button);
  }
  if (nearBottom && running)
    window.scrollTo({ top: document.body.scrollHeight, behavior: "auto" });
}
async function action(fn) {
  clearError();
  try {
    await fn();
  } catch (error) {
    showError(error);
  }
}
$("pair-form").onsubmit = (event) => {
  event.preventDefault();
  void action(async () => {
    await api("pair", {
      code: $("pair-code").value,
      name: $("device-name").value,
    });
    $("pair-code").value = "";
    await loadState();
  });
};
$("disconnect").onclick = () =>
  action(async () => {
    await api("logout", {});
    selected = "";
    setConnected(false);
  });
$("chats").onchange = () =>
  action(async () => {
    selected = $("chats").value;
    await loadChat();
  });
$("new-chat").onclick = () => {
  $("new-form").hidden = false;
};
$("close-new").onclick = () => {
  $("new-form").hidden = true;
};
$("new-form").onsubmit = (event) => {
  event.preventDefault();
  void action(async () => {
    const s = await api("chats", {
      title: $("chat-name").value,
      projectId: $("projects").value,
      providerId: $("providers").value,
    });
    selected = s.id;
    $("new-form").hidden = true;
    await loadState();
  });
};
$("prompt-form").onsubmit = (event) => {
  event.preventDefault();
  if (!selected || requestBusy) return;
  void action(async () => {
    requestBusy = true;
    $("send").disabled = true;
    const draft = $("prompt").value;
    try {
      await api("chats/" + encodeURIComponent(selected) + "/prompt", {
        prompt: draft,
      });
      $("prompt").value = "";
      await loadChat();
    } finally {
      requestBusy = false;
      $("send").disabled =
        !!current && ["running", "approval"].includes(current.session.status);
    }
  });
};
$("stop").onclick = () =>
  action(async () => {
    await api("chats/" + encodeURIComponent(selected) + "/stop", {});
    await loadChat();
  });
$("close-diff").onclick = () => $("diff-dialog").close();
async function poll() {
  if (polling || requestBusy || !connected || document.hidden) return;
  polling = true;
  try {
    await loadState();
  } catch (error) {
    showError(error);
  } finally {
    polling = false;
  }
}
setInterval(poll, 2000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void poll();
});
void loadState().catch((error) => {
  if (!String(error).includes("Pair this device")) showError(error);
});
